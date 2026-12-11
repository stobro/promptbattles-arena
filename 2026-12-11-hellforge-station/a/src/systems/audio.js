import { EVENTS } from '../core/events.js';
import { clamp, lerp } from '../core/math.js';

export const SOUND_RECIPES = Object.freeze({
  shotgun: { duration: 0.8, volume: 0.92, style: 'shotgun' },
  plasma: { duration: 0.24, volume: 0.42, style: 'plasma' },
  rocket: { duration: 0.75, volume: 0.76, style: 'rocket' },
  chainsaw: { duration: 0.3, volume: 0.48, style: 'chainsaw' },
  explosion: { duration: 1.45, volume: 0.95, style: 'explosion' },
  wardenExplosion: { duration: 2.8, volume: 1.2, style: 'wardenExplosion' },
  plasmaImpact: { duration: 0.32, volume: 0.38, style: 'plasmaImpact' },
  fireball: { duration: 0.52, volume: 0.4, style: 'fireball' },
  fireballImpact: { duration: 0.65, volume: 0.55, style: 'fireballImpact' },
  gore: { duration: 0.48, volume: 0.47, style: 'gore' },
  goreHeavy: { duration: 0.8, volume: 0.67, style: 'goreHeavy' },
  gloryKill: { duration: 1.1, volume: 0.85, style: 'gloryKill' },
  distantRoar: { duration: 1.8, volume: 0.65, style: 'roar' },
  impRoar: { duration: 0.8, volume: 0.36, style: 'roar', pitch: 1.45 },
  bruteRoar: { duration: 1.3, volume: 0.67, style: 'roar', pitch: 0.7 },
  bruteCharge: { duration: 1.1, volume: 0.72, style: 'charge' },
  skullLunge: { duration: 0.55, volume: 0.44, style: 'skull' },
  enemyDeath: { duration: 0.7, volume: 0.43, style: 'enemyDeath' },
  enemyHit: { duration: 0.14, volume: 0.22, style: 'enemyHit' },
  playerDamage: { duration: 0.4, volume: 0.55, style: 'playerDamage' },
  playerDeath: { duration: 1.8, volume: 0.9, style: 'playerDeath' },
  jump: { duration: 0.2, volume: 0.18, style: 'jump' },
  doubleJump: { duration: 0.32, volume: 0.29, style: 'doubleJump' },
  dash: { duration: 0.38, volume: 0.4, style: 'dash' },
  land: { duration: 0.28, volume: 0.34, style: 'land' },
  empty: { duration: 0.12, volume: 0.24, style: 'empty' },
  reload: { duration: 0.5, volume: 0.34, style: 'reload' },
  weaponSwitch: { duration: 0.2, volume: 0.24, style: 'switch' },
  hitMarker: { duration: 0.075, volume: 0.13, style: 'hitMarker' },
  pickupHealth: { duration: 0.42, volume: 0.28, style: 'pickupHealth' },
  pickupArmour: { duration: 0.48, volume: 0.3, style: 'pickupArmour' },
  pickupAmmo: { duration: 0.3, volume: 0.25, style: 'pickupAmmo' },
  doorLock: { duration: 0.62, volume: 0.52, style: 'doorLock' },
  doorUnlock: { duration: 0.55, volume: 0.43, style: 'doorUnlock' },
  doorOpen: { duration: 1.3, volume: 0.57, style: 'doorOpen' },
  doorHydraulic: { duration: 0.7, volume: 0.32, style: 'hydraulic' },
  exitOpen: { duration: 2.4, volume: 0.9, style: 'exitOpen' },
  wallBurst: { duration: 1.65, volume: 1, style: 'wallBurst' },
  bossSpawn: { duration: 2.8, volume: 1.1, style: 'bossSpawn' },
  bossPhase: { duration: 1.3, volume: 0.8, style: 'bossPhase' },
  bossDeath: { duration: 2.5, volume: 1.1, style: 'bossDeath' },
  wardenSlam: { duration: 1.2, volume: 0.92, style: 'wardenSlam' },
  wardenSweep: { duration: 1.1, volume: 0.65, style: 'wardenSweep' },
  lava: { duration: 0.55, volume: 0.34, style: 'lava' },
  impact: { duration: 0.18, volume: 0.21, style: 'impact' }
});

const EVENT_SOUNDS = Object.freeze({
  imp: 'impRoar',
  brute: 'bruteRoar',
  skull: 'skullLunge',
  warden: 'distantRoar'
});

function midiToFrequency(note) {
  return 440 * Math.pow(2, (note - 69) / 12);
}

function makeDistortionCurve(amount = 80, samples = 2048) {
  const curve = new Float32Array(samples);
  const k = Math.max(0.01, amount);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = ((3 + k) * x * 20 * (Math.PI / 180)) /
      (Math.PI + k * Math.abs(x));
  }
  return curve;
}

export class AudioSystem {
  constructor(events) {
    this.events = events;
    this.context = null;
    this.unlocked = false;
    this.unlockPromise = null;
    this.disposed = false;
    this.master = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.musicFilter = null;
    this.reverb = null;
    this.reverbGain = null;
    this.noiseBuffer = null;
    this.distortionCurve = makeDistortionCurve(95);
    this.softDistortionCurve = makeDistortionCurve(18);
    this.voices = 0;
    this.maxVoices = 72;
    this.intensity = 0.45;
    this.targetIntensity = 0.45;
    this.arena = 'corridor';
    this.slowMotion = false;
    this.nextStepTime = 0;
    this.step = 0;
    this.bpm = 172;
    this.rootNote = 28;
    this.listener = {
      position: { x: 0, y: 0, z: 0 },
      right: { x: 1, y: 0, z: 0 },
      forward: { x: 0, y: 0, z: -1 }
    };
    this.subscriptions = [];
    this.droneNodes = [];
    this.droneGain = null;

    const on = (type, listener) => {
      if (!events?.on) return;
      this.subscriptions.push(events.on(type, listener));
    };

    on(EVENTS.SOUND, payload => {
      this.play(payload.name, payload.position, payload);
    });
    on(EVENTS.WEAPON_FIRE, payload => {
      const weapon = payload.weapon || payload.name || 'shotgun';
      this.play(weapon, payload.position, {
        power: payload.power,
        pitch: payload.pitch,
        volume: payload.volume
      });
    });
    on(EVENTS.WEAPON_EMPTY, payload => this.play('empty', payload.position));
    on(EVENTS.WEAPON_RELOAD, payload => this.play('reload', payload.position));
    on(EVENTS.WEAPON_SWITCH, payload => this.play('weaponSwitch', payload.position));
    on(EVENTS.PROJECTILE_SPAWN, payload => {
      if (payload.type === 'fireball' || payload.type === 'wardenFireball' || payload.type === 'skullFire') {
        this.play('fireball', payload.position, { power: payload.type === 'wardenFireball' ? 1.6 : 0.8 });
      }
    });
    on(EVENTS.PLAYER_DAMAGE, payload => {
      this.play('playerDamage', payload.position, { amount: payload.amount });
    });
    on(EVENTS.PLAYER_DEATH, payload => this.play('playerDeath', payload.position));
    on(EVENTS.PLAYER_JUMP, payload => {
      this.play(payload.double ? 'doubleJump' : 'jump', payload.position);
    });
    on(EVENTS.PLAYER_DASH, payload => this.play('dash', payload.position));
    on(EVENTS.PLAYER_LAND, payload => {
      this.play('land', payload.position, { power: clamp((payload.speed || 5) / 16, 0.25, 1.4) });
    });
    on(EVENTS.PICKUP_COLLECT, payload => {
      const category = payload.category || payload.type;
      const sound = category === 'health'
        ? 'pickupHealth'
        : category === 'armour'
          ? 'pickupArmour'
          : 'pickupAmmo';
      this.play(sound, payload.position);
    });
    on(EVENTS.ENEMY_ATTACK, payload => {
      const enemyType = payload.enemyType || payload.demonType || payload.kind || payload.enemy?.type;
      if (payload.attack === 'charge') this.play('bruteCharge', payload.position);
      else if (payload.attack === 'lunge') this.play('skullLunge', payload.position);
      else if (enemyType && EVENT_SOUNDS[enemyType] && Math.random() < 0.35) {
        this.play(EVENT_SOUNDS[enemyType], payload.position);
      }
    });
    on(EVENTS.ENEMY_KILLED, payload => {
      this.play('enemyDeath', payload.position, {
        pitch: payload.enemyType === 'brute' ? 0.7 : payload.enemyType === 'skull' ? 1.5 : 1
      });
    });
    on(EVENTS.ENEMY_DAMAGE, payload => {
      if ((payload.amount || 0) > 20) this.play('enemyHit', payload.position);
    });
    on(EVENTS.HIT_MARKER, payload => {
      this.play('hitMarker', null, { pitch: payload.kind === 'kill' ? 0.7 : 1.15 });
    });
    on(EVENTS.BOSS_SPAWN, payload => this.play('bossSpawn', payload.position));
    on(EVENTS.BOSS_PHASE, payload => this.play('bossPhase', payload.position));
    on(EVENTS.BOSS_DEATH, payload => this.play('bossDeath', payload.position));
    on(EVENTS.LAVA_SPLASH, payload => this.play('lava', payload.position));
    on(EVENTS.ARENA_START, payload => this.setArena(payload.id));
    on(EVENTS.MUSIC_INTENSITY, payload => this.setIntensity(payload.value ?? payload.intensity ?? 0.5));
  }

  async unlock() {
    if (this.disposed) return false;
    if (this.unlockPromise) return this.unlockPromise;
    this.unlockPromise = this.initializeContext();
    return this.unlockPromise;
  }

  async initializeContext() {
    try {
      const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AudioContextClass) return false;
      if (!this.context) {
        this.context = new AudioContextClass({ latencyHint: 'interactive' });
        this.buildGraph();
      }
      if (this.context.state === 'suspended') await this.context.resume();
      this.unlocked = this.context.state === 'running';
      if (this.unlocked) {
        this.nextStepTime = this.context.currentTime + 0.06;
        this.startDrone();
      }
      return this.unlocked;
    } catch (error) {
      console.warn('Procedural audio could not be started.', error?.message || error);
      this.unlocked = false;
      return false;
    }
  }

  buildGraph() {
    const context = this.context;
    this.master = context.createGain();
    this.master.gain.value = 0.78;

    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 14;
    compressor.ratio.value = 7;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.2;
    this.master.connect(compressor);
    compressor.connect(context.destination);

    this.sfxGain = context.createGain();
    this.sfxGain.gain.value = 0.78;
    this.sfxGain.connect(this.master);

    this.musicGain = context.createGain();
    this.musicGain.gain.value = 0.32;
    this.musicFilter = context.createBiquadFilter();
    this.musicFilter.type = 'lowpass';
    this.musicFilter.frequency.value = 15000;
    this.musicFilter.Q.value = 0.45;
    this.musicGain.connect(this.musicFilter);
    this.musicFilter.connect(this.master);

    this.riffBus = context.createGain();
    this.riffBus.gain.value = 0.5;
    const drive = context.createWaveShaper();
    drive.curve = this.distortionCurve;
    drive.oversample = '2x';
    const riffFilter = context.createBiquadFilter();
    riffFilter.type = 'lowpass';
    riffFilter.frequency.value = 3300;
    riffFilter.Q.value = 0.7;
    this.riffBus.connect(drive);
    drive.connect(riffFilter);
    riffFilter.connect(this.musicGain);

    this.reverb = context.createConvolver();
    this.reverb.buffer = this.createImpulseResponse(1.25, 2.8);
    this.reverbGain = context.createGain();
    this.reverbGain.gain.value = 0.17;
    this.reverb.connect(this.reverbGain);
    this.reverbGain.connect(this.master);

    this.noiseBuffer = this.createNoiseBuffer(2);
  }

  createNoiseBuffer(seconds) {
    const length = Math.floor(this.context.sampleRate * seconds);
    const buffer = this.context.createBuffer(2, length, this.context.sampleRate);
    let previousLeft = 0;
    let previousRight = 0;
    for (let channel = 0; channel < 2; channel++) {
      const data = buffer.getChannelData(channel);
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        if (channel === 0) {
          previousLeft = previousLeft * 0.18 + white * 0.82;
          data[i] = previousLeft;
        } else {
          previousRight = previousRight * 0.18 + white * 0.82;
          data[i] = previousRight;
        }
      }
    }
    return buffer;
  }

  createImpulseResponse(seconds, decay) {
    const length = Math.floor(this.context.sampleRate * seconds);
    const impulse = this.context.createBuffer(2, length, this.context.sampleRate);
    for (let channel = 0; channel < 2; channel++) {
      const data = impulse.getChannelData(channel);
      for (let i = 0; i < length; i++) {
        const envelope = Math.pow(1 - i / length, decay);
        data[i] = (Math.random() * 2 - 1) * envelope * (i < 80 ? i / 80 : 1);
      }
    }
    return impulse;
  }

  setIntensity(value) {
    this.targetIntensity = clamp(value, 0, 1);
  }

  setArena(id) {
    if (!id) return;
    if (this.arena === id) return;
    this.arena = id;
    const settings = {
      corridor: { bpm: 164, root: 28 },
      reactor: { bpm: 174, root: 28 },
      foundry: { bpm: 184, root: 27 },
      breach: { bpm: 192, root: 26 }
    }[id] || { bpm: 176, root: 28 };
    this.bpm = settings.bpm;
    this.rootNote = settings.root;
    this.step = 0;
    if (this.context) this.nextStepTime = this.context.currentTime + 0.08;
  }

  setSlowMotion(active) {
    this.slowMotion = Boolean(active);
    if (!this.context || !this.musicFilter) return;
    const now = this.context.currentTime;
    this.musicFilter.frequency.cancelScheduledValues(now);
    this.musicFilter.frequency.setTargetAtTime(active ? 780 : 15000, now, active ? 0.06 : 0.18);
  }

  updateListener(listener) {
    if (!listener) return;
    const position = listener.position || listener.body?.position;
    if (position) {
      this.listener.position.x = position.x ?? position[0] ?? 0;
      this.listener.position.y = position.y ?? position[1] ?? 0;
      this.listener.position.z = position.z ?? position[2] ?? 0;
    }
    if (listener.matrixWorld?.elements) {
      const e = listener.matrixWorld.elements;
      this.listener.right.x = e[0];
      this.listener.right.y = e[1];
      this.listener.right.z = e[2];
      this.listener.forward.x = -e[8];
      this.listener.forward.y = -e[9];
      this.listener.forward.z = -e[10];
    }
  }

  createSpatialBus(position, options, duration) {
    const context = this.context;
    const input = context.createGain();
    const volume = clamp((options.volume ?? 1), 0, 2);
    let attenuation = 1;
    let pan = 0;

    if (position) {
      const px = position.x ?? position[0] ?? 0;
      const py = position.y ?? position[1] ?? 0;
      const pz = position.z ?? position[2] ?? 0;
      const dx = px - this.listener.position.x;
      const dy = py - this.listener.position.y;
      const dz = pz - this.listener.position.z;
      const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
      const reference = options.referenceDistance || 5;
      const maximum = options.maxDistance || 85;
      attenuation = clamp(reference / Math.max(reference, distance), 0.035, 1);
      attenuation *= clamp(1 - distance / maximum, 0, 1);
      if (distance > 0.001) {
        pan = clamp((dx * this.listener.right.x + dy * this.listener.right.y + dz * this.listener.right.z) /
          Math.max(2, distance * 0.65), -0.92, 0.92);
      }
    }

    input.gain.value = volume * attenuation;
    let output = input;
    if (context.createStereoPanner) {
      const panner = context.createStereoPanner();
      panner.pan.value = options.pan ?? pan;
      input.connect(panner);
      output = panner;
    }
    output.connect(this.sfxGain);
    if (options.reverb !== 0) {
      const send = context.createGain();
      send.gain.value = options.reverb ?? 0.18;
      output.connect(send);
      send.connect(this.reverb);
    }

    const timeout = globalThis.setTimeout(() => {
      try {
        input.disconnect();
        output.disconnect();
      } catch {
        // Nodes may already have been collected after context shutdown.
      }
      this.voices = Math.max(0, this.voices - 1);
    }, Math.max(100, (duration + 0.35) * 1000));
    if (timeout?.unref) timeout.unref();
    return input;
  }

  oscillator(destination, options) {
    const context = this.context;
    const time = options.time ?? context.currentTime;
    const duration = Math.max(0.015, options.duration ?? 0.2);
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = options.type || 'sine';
    oscillator.frequency.setValueAtTime(Math.max(1, options.frequency || 100), time);
    if (options.endFrequency) {
      oscillator.frequency.exponentialRampToValueAtTime(Math.max(1, options.endFrequency), time + duration);
    }
    if (options.detune) oscillator.detune.value = options.detune;
    const peak = Math.max(0.0001, options.gain ?? 0.2);
    const attack = Math.min(duration * 0.4, options.attack ?? 0.005);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(peak, time + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    oscillator.connect(gain);
    gain.connect(destination);
    oscillator.start(time);
    oscillator.stop(time + duration + 0.025);
    oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
    };
    return oscillator;
  }

  noise(destination, options) {
    const context = this.context;
    const time = options.time ?? context.currentTime;
    const duration = Math.max(0.015, options.duration ?? 0.2);
    const source = context.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.playbackRate.value = options.playbackRate || 1;
    const filter = context.createBiquadFilter();
    filter.type = options.filter || 'lowpass';
    filter.frequency.setValueAtTime(Math.max(20, options.frequency || 1800), time);
    filter.Q.value = options.q ?? 0.7;
    if (options.endFrequency) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(20, options.endFrequency), time + duration);
    }
    const gain = context.createGain();
    const peak = Math.max(0.0001, options.gain ?? 0.2);
    const attack = Math.min(duration * 0.4, options.attack ?? 0.003);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(peak, time + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(destination);
    source.start(time, Math.random() * 0.8);
    source.stop(time + duration + 0.025);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
    return source;
  }

  metallic(destination, time, baseFrequency, gain = 0.15, duration = 0.35) {
    const ratios = [1, 1.413, 1.79, 2.317, 3.11];
    ratios.forEach((ratio, index) => {
      this.oscillator(destination, {
        time,
        duration: duration * (1 - index * 0.08),
        frequency: baseFrequency * ratio,
        endFrequency: baseFrequency * ratio * 0.91,
        type: index % 2 ? 'square' : 'triangle',
        gain: gain / (1 + index * 1.4),
        attack: 0.001
      });
    });
  }

  play(name, position = null, options = {}) {
    if (!this.unlocked || !this.context || this.context.state !== 'running' || this.disposed) return null;
    if (this.voices >= this.maxVoices) return null;
    const recipe = SOUND_RECIPES[name] || SOUND_RECIPES.impact;
    const style = options.style || recipe.style;
    const duration = (options.duration || recipe.duration) * (this.slowMotion ? 1.35 : 1);
    const power = clamp(options.power ?? options.intensity ?? 1, 0.1, 3);
    const pitch = (options.pitch || recipe.pitch || 1) * (this.slowMotion ? 0.72 : 1);
    const volume = (options.volume ?? recipe.volume ?? 0.5) * Math.sqrt(power);
    const bus = this.createSpatialBus(position, { ...options, volume }, duration);
    this.voices++;
    const now = this.context.currentTime + (options.delay || 0);
    const osc = settings => this.oscillator(bus, {
      ...settings,
      frequency: (settings.frequency || 100) * pitch,
      endFrequency: settings.endFrequency ? settings.endFrequency * pitch : undefined
    });
    const noise = settings => this.noise(bus, settings);

    switch (style) {
      case 'shotgun':
        noise({ time: now, duration: 0.3, filter: 'lowpass', frequency: 4200, endFrequency: 480, gain: 0.9 });
        noise({ time: now, duration: 0.075, filter: 'highpass', frequency: 5200, gain: 0.52 });
        osc({ time: now, duration: 0.38, frequency: 105, endFrequency: 34, type: 'sine', gain: 0.82 });
        osc({ time: now, duration: 0.12, frequency: 260, endFrequency: 75, type: 'sawtooth', gain: 0.28 });
        this.metallic(bus, now + 0.27, 510, 0.09, 0.2);
        break;
      case 'plasma':
        osc({ time: now, duration: 0.18, frequency: 1450, endFrequency: 190, type: 'sawtooth', gain: 0.31 });
        osc({ time: now, duration: 0.21, frequency: 2200, endFrequency: 540, type: 'sine', gain: 0.28 });
        noise({ time: now, duration: 0.1, filter: 'bandpass', frequency: 3800, q: 2.5, gain: 0.15 });
        break;
      case 'rocket':
        noise({ time: now, duration: 0.62, filter: 'bandpass', frequency: 1350, endFrequency: 240, q: 0.8, gain: 0.63 });
        osc({ time: now, duration: 0.52, frequency: 115, endFrequency: 33, type: 'sawtooth', gain: 0.42 });
        noise({ time: now, duration: 0.07, filter: 'highpass', frequency: 4200, gain: 0.32 });
        break;
      case 'chainsaw':
        osc({ time: now, duration, frequency: 92, endFrequency: 118, type: 'sawtooth', gain: 0.32 });
        osc({ time: now, duration, frequency: 184, endFrequency: 236, type: 'square', gain: 0.18 });
        noise({ time: now, duration, filter: 'bandpass', frequency: 1550, q: 1.7, gain: 0.29 });
        break;
      case 'explosion':
      case 'wardenExplosion': {
        const scale = style === 'wardenExplosion' ? 1.8 : 1;
        noise({ time: now, duration: 1.15 * scale, filter: 'lowpass', frequency: 1250, endFrequency: 75, gain: 0.9 });
        noise({ time: now, duration: 0.12, filter: 'highpass', frequency: 3300, gain: 0.46 });
        osc({ time: now, duration: 0.95 * scale, frequency: 72, endFrequency: 21, type: 'sine', gain: 0.95 });
        osc({ time: now, duration: 0.5 * scale, frequency: 155, endFrequency: 30, type: 'sawtooth', gain: 0.3 });
        for (let i = 0; i < 4 * scale; i++) {
          noise({ time: now + 0.12 + i * 0.09, duration: 0.16, filter: 'bandpass', frequency: 500 + Math.random() * 1300, gain: 0.14 });
        }
        break;
      }
      case 'plasmaImpact':
        osc({ time: now, duration: 0.24, frequency: 1900, endFrequency: 120, type: 'sawtooth', gain: 0.25 });
        noise({ time: now, duration: 0.2, filter: 'bandpass', frequency: 3900, endFrequency: 700, q: 2, gain: 0.25 });
        break;
      case 'fireball':
        noise({ time: now, duration: 0.44, filter: 'bandpass', frequency: 760, endFrequency: 1500, q: 1.1, gain: 0.25 });
        osc({ time: now, duration: 0.42, frequency: 155, endFrequency: 85, type: 'sawtooth', gain: 0.16 });
        break;
      case 'fireballImpact':
        noise({ time: now, duration: 0.52, filter: 'lowpass', frequency: 1700, endFrequency: 120, gain: 0.48 });
        osc({ time: now, duration: 0.42, frequency: 95, endFrequency: 29, type: 'sine', gain: 0.42 });
        break;
      case 'gore':
      case 'goreHeavy':
        noise({ time: now, duration: style === 'goreHeavy' ? 0.65 : 0.35, filter: 'bandpass', frequency: 850, endFrequency: 170, q: 0.8, gain: 0.5 });
        noise({ time: now + 0.025, duration: 0.18, filter: 'highpass', frequency: 2400, gain: 0.15 });
        osc({ time: now, duration: 0.36, frequency: 135, endFrequency: 42, type: 'triangle', gain: 0.22 });
        break;
      case 'gloryKill':
        osc({ time: now, duration: 0.65, frequency: 82, endFrequency: 150, type: 'sawtooth', gain: 0.34 });
        noise({ time: now, duration: 0.72, filter: 'bandpass', frequency: 1300, endFrequency: 300, gain: 0.54 });
        osc({ time: now + 0.4, duration: 0.5, frequency: 95, endFrequency: 28, type: 'sine', gain: 0.65 });
        this.metallic(bus, now + 0.1, 190, 0.17, 0.5);
        break;
      case 'roar':
      case 'bossSpawn':
        osc({ time: now, duration, frequency: style === 'bossSpawn' ? 58 : 88, endFrequency: 36, type: 'sawtooth', gain: 0.35 });
        osc({ time: now, duration: duration * 0.8, frequency: 117, endFrequency: 52, type: 'square', gain: 0.14 });
        noise({ time: now, duration, filter: 'lowpass', frequency: 1050, endFrequency: 240, gain: 0.38 });
        if (style === 'bossSpawn') {
          osc({ time: now, duration: 2.4, frequency: 38, endFrequency: 24, type: 'sine', gain: 0.85 });
          noise({ time: now + 0.25, duration: 1.8, filter: 'lowpass', frequency: 340, gain: 0.55 });
        }
        break;
      case 'charge':
        osc({ time: now, duration: 0.85, frequency: 52, endFrequency: 105, type: 'sawtooth', gain: 0.42 });
        noise({ time: now, duration: 0.9, filter: 'lowpass', frequency: 520, gain: 0.42 });
        for (let i = 0; i < 5; i++) {
          osc({ time: now + i * 0.14, duration: 0.12, frequency: 64, endFrequency: 38, type: 'sine', gain: 0.35 });
        }
        break;
      case 'skull':
        osc({ time: now, duration: 0.45, frequency: 480, endFrequency: 1250, type: 'sawtooth', gain: 0.17 });
        noise({ time: now, duration: 0.5, filter: 'bandpass', frequency: 2100, endFrequency: 4300, q: 3, gain: 0.28 });
        break;
      case 'enemyDeath':
        osc({ time: now, duration: 0.56, frequency: 175, endFrequency: 42, type: 'sawtooth', gain: 0.22 });
        noise({ time: now, duration: 0.48, filter: 'bandpass', frequency: 1000, endFrequency: 210, gain: 0.3 });
        break;
      case 'enemyHit':
        noise({ time: now, duration: 0.1, filter: 'bandpass', frequency: 1250, gain: 0.25 });
        osc({ time: now, duration: 0.1, frequency: 185, endFrequency: 90, type: 'triangle', gain: 0.14 });
        break;
      case 'playerDamage':
        osc({ time: now, duration: 0.3, frequency: 95, endFrequency: 43, type: 'sine', gain: 0.48 });
        noise({ time: now, duration: 0.22, filter: 'lowpass', frequency: 900, gain: 0.3 });
        break;
      case 'playerDeath':
        osc({ time: now, duration: 1.5, frequency: 115, endFrequency: 24, type: 'sawtooth', gain: 0.43 });
        noise({ time: now, duration: 1.3, filter: 'lowpass', frequency: 1100, endFrequency: 90, gain: 0.48 });
        break;
      case 'jump':
      case 'doubleJump':
        noise({ time: now, duration: 0.15, filter: 'bandpass', frequency: 650, endFrequency: 1400, gain: 0.14 });
        if (style === 'doubleJump') osc({ time: now, duration: 0.25, frequency: 220, endFrequency: 520, type: 'sine', gain: 0.2 });
        break;
      case 'dash':
        noise({ time: now, duration: 0.32, filter: 'bandpass', frequency: 430, endFrequency: 3100, q: 0.8, gain: 0.4 });
        osc({ time: now, duration: 0.25, frequency: 90, endFrequency: 240, type: 'sawtooth', gain: 0.15 });
        break;
      case 'land':
        osc({ time: now, duration: 0.2, frequency: 85, endFrequency: 36, type: 'sine', gain: 0.38 * power });
        noise({ time: now, duration: 0.16, filter: 'lowpass', frequency: 650, gain: 0.24 * power });
        break;
      case 'empty':
        this.metallic(bus, now, 920, 0.14, 0.07);
        break;
      case 'reload':
      case 'switch':
        this.metallic(bus, now, style === 'reload' ? 420 : 650, 0.18, 0.18);
        noise({ time: now + 0.04, duration: 0.16, filter: 'bandpass', frequency: 1800, gain: 0.12 });
        break;
      case 'hitMarker':
        osc({ time: now, duration: 0.055, frequency: 1400, endFrequency: 850, type: 'square', gain: 0.13 });
        break;
      case 'pickupHealth':
      case 'pickupArmour':
      case 'pickupAmmo': {
        const notes = style === 'pickupHealth' ? [64, 71, 76] : style === 'pickupArmour' ? [52, 59, 64] : [57, 64];
        notes.forEach((note, index) => {
          osc({ time: now + index * 0.065, duration: 0.2, frequency: midiToFrequency(note), type: 'sine', gain: 0.18 });
        });
        break;
      }
      case 'doorLock':
      case 'doorUnlock':
        this.metallic(bus, now, style === 'doorLock' ? 145 : 240, 0.34, 0.48);
        osc({ time: now, duration: 0.3, frequency: 75, endFrequency: 40, type: 'sine', gain: 0.35 });
        break;
      case 'doorOpen':
      case 'hydraulic':
        osc({ time: now, duration, frequency: 48, endFrequency: 72, type: 'sawtooth', gain: 0.2 });
        noise({ time: now, duration, filter: 'bandpass', frequency: 430, endFrequency: 900, q: 2, gain: 0.27 });
        this.metallic(bus, now + duration * 0.7, 180, 0.18, 0.3);
        break;
      case 'exitOpen':
        osc({ time: now, duration: 2.1, frequency: 55, endFrequency: 220, type: 'sawtooth', gain: 0.22 });
        osc({ time: now + 0.25, duration: 1.8, frequency: 220, endFrequency: 880, type: 'sine', gain: 0.22 });
        noise({ time: now, duration: 2, filter: 'highpass', frequency: 300, endFrequency: 5000, gain: 0.28 });
        break;
      case 'wallBurst':
        noise({ time: now, duration: 1.25, filter: 'lowpass', frequency: 1700, endFrequency: 85, gain: 0.95 });
        osc({ time: now, duration: 1, frequency: 82, endFrequency: 24, type: 'sine', gain: 0.9 });
        for (let i = 0; i < 9; i++) this.metallic(bus, now + Math.random() * 0.65, 160 + Math.random() * 600, 0.05, 0.2);
        break;
      case 'bossPhase':
        osc({ time: now, duration: 1, frequency: 62, endFrequency: 41, type: 'sawtooth', gain: 0.42 });
        osc({ time: now, duration: 0.9, frequency: 93, endFrequency: 62, type: 'square', gain: 0.17 });
        noise({ time: now, duration: 1, filter: 'lowpass', frequency: 800, gain: 0.35 });
        break;
      case 'bossDeath':
        osc({ time: now, duration: 2.1, frequency: 105, endFrequency: 19, type: 'sawtooth', gain: 0.48 });
        noise({ time: now, duration: 2.2, filter: 'lowpass', frequency: 1500, endFrequency: 60, gain: 0.68 });
        break;
      case 'wardenSlam':
        osc({ time: now, duration: 0.9, frequency: 68, endFrequency: 20, type: 'sine', gain: 0.95 });
        noise({ time: now, duration: 0.75, filter: 'lowpass', frequency: 900, endFrequency: 80, gain: 0.7 });
        break;
      case 'wardenSweep':
        noise({ time: now, duration: 1, filter: 'bandpass', frequency: 300, endFrequency: 2600, gain: 0.4 });
        osc({ time: now, duration: 0.9, frequency: 65, endFrequency: 170, type: 'sawtooth', gain: 0.28 });
        break;
      case 'lava':
        noise({ time: now, duration: 0.5, filter: 'lowpass', frequency: 720, endFrequency: 180, gain: 0.32 });
        osc({ time: now, duration: 0.3, frequency: 105, endFrequency: 45, type: 'sine', gain: 0.2 });
        break;
      default:
        noise({ time: now, duration: 0.14, filter: 'bandpass', frequency: 1600, gain: 0.2 });
        this.metallic(bus, now, 520, 0.08, 0.12);
    }

    return { name, style, endTime: now + duration };
  }

  musicKick(time, strength = 1) {
    this.oscillator(this.musicGain, {
      time,
      duration: 0.19,
      frequency: 155,
      endFrequency: 43,
      type: 'sine',
      gain: 0.47 * strength,
      attack: 0.001
    });
    this.noise(this.musicGain, {
      time,
      duration: 0.025,
      filter: 'highpass',
      frequency: 4200,
      gain: 0.09 * strength
    });
  }

  musicSnare(time, strength = 1) {
    this.noise(this.musicGain, {
      time,
      duration: 0.17,
      filter: 'bandpass',
      frequency: 1750,
      q: 0.65,
      gain: 0.24 * strength
    });
    this.oscillator(this.musicGain, {
      time,
      duration: 0.11,
      frequency: 205,
      endFrequency: 130,
      type: 'triangle',
      gain: 0.12 * strength
    });
  }

  musicHat(time, open = false) {
    this.noise(this.musicGain, {
      time,
      duration: open ? 0.12 : 0.035,
      filter: 'highpass',
      frequency: 6600,
      gain: open ? 0.065 : 0.045
    });
  }

  musicRiff(time, note, duration, palmMuted, accent = 1) {
    const frequency = midiToFrequency(note);
    const length = palmMuted ? Math.min(duration, 0.105) : duration * 0.92;
    for (const ratio of [1, 1.4983]) {
      this.oscillator(this.riffBus, {
        time,
        duration: length,
        frequency: frequency * ratio,
        type: 'sawtooth',
        gain: (palmMuted ? 0.095 : 0.12) * accent,
        attack: 0.003,
        detune: ratio === 1 ? -4 : 4
      });
    }
    this.oscillator(this.musicGain, {
      time,
      duration: length * 1.08,
      frequency: frequency * 0.5,
      type: 'square',
      gain: 0.105 * accent,
      attack: 0.004
    });
  }

  scheduleMusicStep(step, time) {
    const sixteenth = 60 / this.bpm / 4;
    const index = step % 16;
    const bar = Math.floor(step / 16);
    const intensity = this.intensity;
    const kickSteps = intensity > 0.72 ? [0, 2, 3, 6, 8, 10, 11, 14] : [0, 3, 6, 8, 11, 14];
    if (kickSteps.includes(index)) {
      this.musicKick(time, 0.78 + intensity * 0.28);
      if (intensity > 0.38 && (index === 0 || index === 6 || index === 8 || index === 14)) {
        this.musicKick(time + sixteenth * 0.48, 0.62 + intensity * 0.2);
      }
    }
    if (index === 4 || index === 12) this.musicSnare(time, 0.85 + intensity * 0.3);
    if (intensity > 0.82 && index === 15) this.musicSnare(time + sixteenth * 0.5, 0.5);
    if (index % 2 === 0 || intensity > 0.65) this.musicHat(time, index === 14);

    const riffs = {
      corridor: [0, 0, 3, 0, 5, 0, 3, -2, 0, 0, 7, 5, 3, 0, -2, 0],
      reactor: [0, 0, 3, 0, 5, 3, 0, -2, 0, 0, 8, 7, 5, 3, -2, 0],
      foundry: [0, 1, 0, 6, 0, 1, 7, 6, 0, 1, 0, 8, 7, 6, 1, -2],
      breach: [0, 0, 1, 0, 6, 5, 1, 0, 0, 8, 7, 6, 1, 0, -2, -4]
    };
    const pattern = riffs[this.arena] || riffs.reactor;
    const active = intensity > 0.18 && (index % 2 === 0 || intensity > 0.62 || [3, 7, 11, 15].includes(index));
    if (active) {
      const chordShift = bar % 4 === 3 && index >= 8 ? -2 : 0;
      const palmMuted = intensity < 0.8 || ![0, 6, 8, 14].includes(index);
      this.musicRiff(
        time,
        this.rootNote + pattern[index] + chordShift,
        sixteenth * (index % 4 === 0 ? 1.85 : 0.95),
        palmMuted,
        index === 0 || index === 8 ? 1.25 : 0.88
      );
    }

    if (intensity > 0.88 && index % 4 === 2) {
      this.oscillator(this.riffBus, {
        time,
        duration: sixteenth * 1.6,
        frequency: midiToFrequency(this.rootNote + 24 + pattern[index]),
        endFrequency: midiToFrequency(this.rootNote + 24 + pattern[index] - 1),
        type: 'square',
        gain: 0.035
      });
    }
  }

  startDrone() {
    if (!this.context || this.droneNodes.length) return;
    const context = this.context;
    this.droneGain = context.createGain();
    this.droneGain.gain.value = 0.035;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 240;
    this.droneGain.connect(filter);
    filter.connect(this.musicGain);
    for (const [frequency, type, detune] of [[36.71, 'sawtooth', -7], [55, 'triangle', 5], [73.42, 'sine', 0]]) {
      const oscillator = context.createOscillator();
      oscillator.type = type;
      oscillator.frequency.value = frequency;
      oscillator.detune.value = detune;
      oscillator.connect(this.droneGain);
      oscillator.start();
      this.droneNodes.push(oscillator, filter);
    }
  }

  update(dt, listener) {
    this.updateListener(listener);
    if (!this.unlocked || !this.context || this.context.state !== 'running') return;
    this.intensity = lerp(this.intensity, this.targetIntensity, 1 - Math.exp(-2.8 * dt));
    const now = this.context.currentTime;
    this.musicGain.gain.setTargetAtTime(0.2 + this.intensity * 0.22, now, 0.12);
    if (this.droneGain) {
      this.droneGain.gain.setTargetAtTime(this.arena === 'corridor' ? 0.018 : 0.025 + this.intensity * 0.027, now, 0.2);
    }

    const sixteenth = 60 / this.bpm / 4;
    if (this.nextStepTime < now - 0.5) this.nextStepTime = now + 0.03;
    let scheduled = 0;
    while (this.nextStepTime < now + 0.14 && scheduled < 24) {
      this.scheduleMusicStep(this.step, this.nextStepTime);
      this.nextStepTime += sixteenth;
      this.step++;
      scheduled++;
    }
  }

  async suspend() {
    if (!this.context) return false;
    try {
      await this.context.suspend();
      this.unlocked = false;
      return true;
    } catch {
      return false;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const unsubscribe of this.subscriptions) unsubscribe?.();
    this.subscriptions.length = 0;
    for (const node of this.droneNodes) {
      try {
        node.stop?.();
        node.disconnect?.();
      } catch {
        // Already stopped.
      }
    }
    this.droneNodes.length = 0;
    if (this.context && this.context.state !== 'closed') this.context.close().catch(() => {});
    this.context = null;
    this.unlocked = false;
  }
}