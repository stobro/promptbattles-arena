import {
  clamp,
  saturate,
  lerp,
  smoothstep,
  damp,
  hash32,
  createRng
} from '../core/math.js';

import {
  GAME,
  CLOCK,
  AUDIO,
  EVENT_TYPES
} from '../data/tuning.js';

import {
  noteFrequency
} from '../data/score.js';

const STEP = CLOCK.dt;

const EVENT_NAMES = new Map();

for (const [key, value] of Object.entries(EVENT_TYPES)) {
  EVENT_NAMES.set(value, key);
}

const PRIORITIES = Object.freeze({
  SHOT: 5,
  HERO_SHOT: 6,
  ENEMY_SHOT: 4,

  IMPACT: 3,
  PROJECTILE_IMPACT: 3,

  FOOTSTEP: 1,
  MACHINE_STEP: 1,

  HERO_JUMP: 4,
  HERO_LAND: 4,

  HERO_HIT: 7,
  HERO_DEATH: 9,
  HERO_RESPAWN: 7,

  ENEMY_TELEGRAPH: 3,
  ENEMY_HIT: 2,

  ENEMY_DESTROYED: 6,
  MACHINE_DESTROYED: 6,

  HATCH_OPEN: 4,
  HATCH_CLOSE: 3,

  DRONE_DIVE: 5,

  HAZARD_WARNING: 5,
  HAZARD_TRIGGER: 5,

  EXPLOSION: 7,
  DOME_BURST: 7,

  STRUCTURE_BREAK: 5,
  TOWER_SECTION_BREAK: 5,

  TOWER_COLLAPSE: 8,
  TOWER_CASCADE: 7,

  PLATFORM_START: 3,
  PLATFORM_STOP: 3,

  BOSS_RISE: 9,
  BOSS_REVEAL: 9,

  BOSS_TELEGRAPH: 6,
  BOSS_BEAM: 7,
  BOSS_BEAM_FIRE: 7,

  BOSS_HEART_OPEN: 8,
  BOSS_COMPONENT_BREAK: 8,

  BOSS_COLLAPSE: 9,
  BOSS_EXPLOSION: 10,
  BOSS_DEFEATED: 10,

  PICKUP_COLLECT: 5,
  EXTRA_LIFE: 7,

  CHECKPOINT: 4,
  ZONE_ENTER: 4,

  VICTORY: 10,
  DEFEAT: 9
});

const COOLDOWNS = Object.freeze({
  footstep: 0.071,
  machineStep: 0.091,

  heroShot: 0.029,
  enemyShot: 0.039,

  impact: 0.023,
  enemyHit: 0.037,

  enemyDestroyed: 0.039,

  explosion: 0.043,
  smallExplosion: 0.057,

  hatch: 0.117,
  telegraph: 0.071,

  steam: 0.091,

  drone: 0.139,

  rubble: 0.071,

  towerCollapse: 0.73,

  platformStart: 0.213,
  platformStop: 0.213,

  bossRise: 1.19,
  beam: 0.117,
  beamWarning: 0.139,

  heart: 0.231,

  bossBreakdown: 0.419,

  bossExplosion: 0.79,

  victory: 1.71,

  defeat: 1.13
});

const MAX_EVENTS_PER_WINDOW = AUDIO.maxEffectsPerFrame ??
  AUDIO.maxSoundEvents ??
  27;

const SFX_SEED = 0x501dc1de;

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function eventKey(event) {
  const type = typeof event === 'string'
    ? event
    : event?.type ??
      event?.kind ??
      event?.eventType ??
      '';

  const raw = EVENT_NAMES.get(type) ?? type;

  return String(raw)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .toUpperCase();
}

function eventData(event) {
  if (!event) return {};

  return event.payload
    ? { ...event.payload, ...event }
    : event;
}

function pointOf(value) {
  const point = value?.position ??
    value?.origin ??
    value?.point ??
    value;

  const x = point?.x ?? value?.x;
  const y = point?.y ?? value?.y;

  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }

  return { x, y };
}

function textHash(value) {
  const text = String(value ?? '');

  let result = 0x811c9dc5;

  for (let i = 0; i < text.length; i++) {
    result ^= text.charCodeAt(i);

    result = Math.imul(
      result,
      0x01000193
    );
  }

  return result >>> 0;
}

function cameraOf(camera) {
  if (!camera) return null;

  if (
    typeof camera.sample === 'function' &&
    !camera.interpolated
  ) {
    return camera.sample(1);
  }

  return camera;
}

function heroOf(game) {
  return game?.hero ??
    game?.player ??
    null;
}

function pitchRatio(semitones) {
  return Math.pow(
    2,
    finite(semitones) / 12
  );
}

function emptySpatial() {
  return {
    pan: 0,
    gain: 1,
    volume: 1,

    distance: 0,
    attenuation: 1,

    screenX: 0.5,
    screenY: 0.5,

    normalizedX: 0,
    normalizedY: 0,

    audible: true,
    visible: true
  };
}

export function spatialParameters(position, camera) {
  const point = pointOf(position);

  const view = cameraOf(camera);

  if (!point || !view) {
    return emptySpatial();
  }

  const width = Math.max(
    1,
    finite(
      view.viewport?.width ??
      view.screenWidth ??
      view.width,
      1440
    )
  );

  const height = Math.max(
    1,
    finite(
      view.viewport?.height ??
      view.screenHeight ??
      view.height,
      1080
    )
  );

  const scale = Math.max(
    0.0001,
    finite(view.scale ?? view.zoom, 1)
  );

  const centerX = finite(
    view.x ?? view.centerX
  );

  const centerY = finite(
    view.y ?? view.centerY
  );

  const dx = point.x - centerX;
  const dy = point.y - centerY;

  const nx = dx * scale /
    (width * 0.5);

  const ny = dy * scale /
    (height * 0.5);

  const horizontal = Math.max(
    0,
    Math.abs(nx) - 0.57
  );

  const vertical = Math.max(
    0,
    Math.abs(ny) - 0.71
  );

  const distance = Math.hypot(
    horizontal,
    vertical * 0.79
  );

  const attenuation = 1 /
    (1 + distance * distance * 1.31);

  const outside = Math.max(
    Math.abs(nx),
    Math.abs(ny)
  );

  const fade = 1 - smoothstep(
    2.1,
    3.71,
    outside
  );

  const gain = clamp(
    attenuation * fade,
    0,
    1
  );

  return {
    pan: clamp(
      nx * 0.673,
      -0.917,
      0.917
    ),

    gain,
    volume: gain,

    distance: Math.hypot(dx, dy),

    attenuation,

    screenX: 0.5 + nx * 0.5,
    screenY: 0.5 + ny * 0.5,

    normalizedX: nx,
    normalizedY: ny,

    audible: gain > 0.013,

    visible: Math.abs(nx) <= 1 &&
      Math.abs(ny) <= 1
  };
}

export function soundPriority(event) {
  if (Number.isFinite(event?.priority)) {
    return clamp(event.priority, 0, 12);
  }

  const key = eventKey(event);

  return PRIORITIES[key] ??
    (
      key.startsWith('BOSS_')
        ? 7
        : key.startsWith('HERO_')
          ? 5
          : 3
    );
}

export function variationForEvent(event) {
  const data = eventData(event);

  const seed = hash32(
    (data.seed ?? SFX_SEED) ^
    Math.imul(
      finite(data.sequence ?? data.tick, 1) + 1,
      0x71917
    ) ^
    textHash(
      data.ownerId ??
      data.enemyId ??
      data.hazardId ??
      data.id ??
      eventKey(data)
    )
  );

  const rng = createRng(seed);

  return {
    seed,

    pitch: rng.range(0.941, 1.061),

    semitones: rng.range(-0.91, 0.91),

    gain: rng.range(0.891, 1.057),

    duration: rng.range(0.913, 1.091),

    brightness: rng.range(0.817, 1.183),

    pan: rng.range(-0.043, 0.043),

    phase: rng.range(0, Math.PI * 2),

    sign: rng.range(0, 1) < 0.5 ? -1 : 1,

    index: Math.floor(rng.range(0, 8))
  };
}

export class SoundEffects {
  constructor(synth) {
    if (!synth) {
      throw new TypeError('SoundEffects requires a Synth');
    }

    this.synth = synth;

    this.initialized = false;

    this.game = null;
    this.camera = null;

    this.seed = SFX_SEED;

    this.time = 0;

    this.enabled = true;

    this._serial = 0;

    this._cooldowns = new Map();

    this._windowStart = 0;
    this._windowCount = 0;

    this._lastEventSequence = -1;

    this._lastTick = -1;
    this._lastZone = null;

    this._lastBossState = null;

    this._motor = {
      active: false,
      platformId: null,

      nextTime: 0,

      speed: 0,
      gain: 0,

      pan: 0,

      voices: []
    };

    this._bossHum = {
      active: false,
      nextTime: 0,

      gain: 0,
      pan: 0,

      voices: []
    };

    this._loops = new Set();

    this._lastVictoryAt = -Infinity;
    this._lastBreakdownAt = -Infinity;

    this.stats = {
      events: 0,
      played: 0,
      suppressed: 0,

      voices: 0,

      shots: 0,
      impacts: 0,
      explosions: 0,

      steps: 0,
      machines: 0,

      bossSounds: 0,
      motorPulses: 0
    };
  }

  initialize() {
    if (this.initialized) return true;

    if (!this.synth.initialize()) return false;

    const channels = [
      ['effects', 1],
      ['heroFX', 0.97],
      ['machineFX', 0.87],
      ['impactFX', 0.91],
      ['eruptionFX', 0.93],
      ['bossFX', 0.97],
      ['interfaceFX', 0.87],
      ['ambience', 0.67]
    ];

    for (const [name, gain] of channels) {
      if (!this.synth.channels.has(name)) {
        this.synth.createChannel(name, {
          bus: 'effects',
          gain
        });
      }
    }

    this.initialized = true;

    return true;
  }

  _allow(id, priority, interval = null) {
    const now = this.synth.time;

    if (
      now - this._windowStart >= 0.031 ||
      now < this._windowStart
    ) {
      this._windowStart = now;
      this._windowCount = 0;
    }

    const cooldown = interval ??
      COOLDOWNS[id] ??
      0.023;

    const last = this._cooldowns.get(id);

    if (
      last !== undefined &&
      now >= last &&
      now - last < cooldown
    ) {
      this.stats.suppressed++;
      return false;
    }

    if (
      this._windowCount >= MAX_EVENTS_PER_WINDOW &&
      priority < 7
    ) {
      this.stats.suppressed++;
      return false;
    }

    if (
      this.synth.activeVoices >
        this.synth.maxVoices * 0.89 &&
      priority <= 2
    ) {
      this.stats.suppressed++;
      return false;
    }

    this._cooldowns.set(id, now);
    this._windowCount++;

    return true;
  }

  _parameters(
    id,
    position,
    intensity = 1,
    variation = null,
    data = {}
  ) {
    const raw = typeof variation === 'number'
      ? variationForEvent({
        seed: variation,
        sequence: this._serial
      })
      : variation ??
        variationForEvent({
          ...data,
          id,
          sequence: ++this._serial
        });

    const spatial = spatialParameters(
      position,
      this.camera
    );

    const priority = data.priority ??
      soundPriority(data.type ?? id);

    return {
      ...data,

      id,

      position,

      intensity: clamp(
        finite(intensity, 1),
        0,
        2.71
      ),

      start: this.synth.time +
        Math.max(0, data.delayAudio ?? 0.003),

      variation: raw,

      pitch: finite(raw.pitch, 1),

      durationScale: finite(raw.duration, 1),

      brightness: finite(raw.brightness, 1),

      seed: raw.seed ?? this.seed,

      spatial,

      pan: clamp(
        spatial.pan +
          finite(raw.pan) * 0.5,
        -0.951,
        0.951
      ),

      gain: spatial.gain *
        clamp(finite(intensity, 1), 0, 2.71) *
        finite(raw.gain, 1),

      priority
    };
  }

  _track(voice) {
    if (!voice) return null;

    if (Array.isArray(voice)) {
      this.stats.voices += voice.filter(Boolean).length;
    } else {
      this.stats.voices++;
    }

    return voice;
  }

  _sweep(
    params,
    channel,
    from,
    to,
    offset,
    duration,
    gain,
    options = {}
  ) {
    const pitch = options.fixedPitch
      ? 1
      : params.pitch;

    const durationScale = options.fixedDuration
      ? 1
      : params.durationScale;

    return this._track(
      this.synth.sweep(
        channel,

        from * pitch,
        to * pitch,

        params.start + offset,

        Math.max(
          0.003,
          duration * durationScale
        ),

        {
          pan: params.pan,
          priority: params.priority,

          tag: 'effects',

          ...options,

          gain: Math.max(
            0.00001,
            gain * params.gain
          )
        }
      )
    );
  }

  _pulse(
    params,
    channel,
    frequency,
    offset,
    duration,
    gain,
    options = {}
  ) {
    return this._track(
      this.synth.pulse(
        channel,

        frequency * (
          options.fixedPitch
            ? 1
            : params.pitch
        ),

        params.start + offset,

        duration * (
          options.fixedDuration
            ? 1
            : params.durationScale
        ),

        {
          pan: params.pan,
          priority: params.priority,

          tag: 'effects',

          ...options,

          gain: Math.max(
            0.00001,
            gain * params.gain
          )
        }
      )
    );
  }

  _noise(
    params,
    channel,
    offset,
    duration,
    gain,
    options = {}
  ) {
    const seed = hash32(
      params.seed ^
      Math.round(offset * 100000) ^
      Math.round(duration * 1000)
    );

    return this._track(
      this.synth.noise(
        channel,

        params.start + offset,

        duration * (
          options.fixedDuration
            ? 1
            : params.durationScale
        ),

        {
          pan: params.pan,
          priority: params.priority,

          tag: 'effects',

          seed,

          ...options,

          gain: Math.max(
            0.00001,
            gain * params.gain
          )
        }
      )
    );
  }

  play(
    id,
    position = null,
    intensity = 1,
    variation = null
  ) {
    if (
      !this.enabled ||
      !this.initialize() ||
      !this.synth.running ||
      this.synth.muted
    ) return null;

    const data = typeof id === 'object'
      ? eventData(id)
      : { type: id };

    const key = eventKey(data);

    if (typeof id === 'object') {
      position = pointOf(data) ?? position;

      intensity = data.intensity ??
        data.strength ??
        intensity;
    }

    const params = this._parameters(
      key,
      position,
      intensity,
      variation,
      data
    );

    if (
      !params.spatial.audible &&
      params.priority < 9
    ) {
      this.stats.suppressed++;
      return null;
    }

    if (params.priority >= 9) {
      params.gain = Math.max(
        params.gain,
        params.intensity * 0.57
      );
    }

    let result = null;

    switch (key) {
      case 'SHOT':
      case 'HERO_SHOT':
      case 'ENEMY_SHOT':
      case 'PROJECTILE_SPAWN':
      case 'FIRE':
        result = this.shot(params);
        break;

      case 'IMPACT':
      case 'PROJECTILE_IMPACT':
      case 'ENEMY_HIT':
        result = this.impact(params);
        break;

      case 'FOOTSTEP':
      case 'HERO_STEP':
      case 'MACHINE_STEP':
      case 'HERO_JUMP':
      case 'JUMP':
      case 'HERO_LAND':
      case 'LAND':
      case 'LANDING':
        result = this.footstep(params);
        break;

      case 'ENEMY_TELEGRAPH':
      case 'ENEMY_EMERGE':
      case 'MACHINE_EMERGE':
      case 'ENEMY_DESTROYED':
      case 'MACHINE_DESTROYED':
      case 'ENEMY_DEATH':
      case 'DRONE_DIVE':
      case 'POD_LAUNCH':
      case 'HATCH_OPEN':
      case 'HATCH_CLOSE':
      case 'HATCH':
      case 'STEAM':
      case 'VENT':
      case 'STRUCTURE_STEAM':
        result = this.machine(params);
        break;

      case 'EXPLOSION':
      case 'GROUND_EXPLOSION':
      case 'DOME_BURST':
      case 'DETONATION':
      case 'HAZARD_TRIGGER':
      case 'BOSS_EXPLOSION':
        result = this.explosion(params);
        break;

      case 'HAZARD_WARNING':
      case 'ERUPTION_WARNING':
        result = this._warning(params);
        break;

      case 'TOWER_COLLAPSE':
      case 'STRUCTURE_COLLAPSE':
      case 'COLLAPSE_START':
      case 'STRUCTURE_BREAK':
      case 'BUILDING_BREAK':
      case 'TOWER_SECTION_BREAK':
      case 'TOWER_SECTION_COLLAPSE':
      case 'TOWER_CASCADE':
      case 'CASCADE_START':
      case 'RUBBLE':
      case 'DEBRIS':
        result = this.towerCollapse(params);
        break;

      case 'PLATFORM_START':
      case 'PLATFORM_STOP':
      case 'LIFT_START':
      case 'LIFT_STOP':
      case 'PLATFORM_MOTOR':
        result = this.platformMotor(params);
        break;

      case 'BOSS_RISE':
      case 'BOSS_REVEAL':
      case 'BOSS_EMERGENCE':
      case 'OBSERVATORY_OPEN':
        result = this.bossRise(params);
        break;

      case 'BOSS_TELEGRAPH':
      case 'BOSS_PATTERN':
      case 'BOSS_PATTERN_START':
      case 'BOSS_BEAM':
      case 'BOSS_BEAM_FIRE':
      case 'BOSS_BEAM_IMPACT':
      case 'BOSS_SWEEP':
      case 'ENERGY_SWEEP':
      case 'LASER':
      case 'LASER_FIRE':
        result = this.energySweep(params);
        break;

      case 'BOSS_HEART_OPEN':
      case 'BOSS_ARMOR_BREAK':
      case 'BOSS_COMPONENT_BREAK':
      case 'BOSS_COLLAPSE':
      case 'BOSS_BREAKDOWN':
      case 'BOSS_DEFEATED':
        result = this.bossBreakdown(params);
        break;

      case 'HERO_HIT':
      case 'HERO_DEATH':
      case 'HERO_RESPAWN':
      case 'LIFE_LOST':
        result = this._heroReaction(params);
        break;

      case 'PICKUP_COLLECT':
      case 'EXTRA_LIFE':
      case 'CHECKPOINT':
      case 'ZONE_ENTER':
        result = this._reward(params);
        break;

      case 'VICTORY':
        result = this.victory(params);
        break;

      case 'DEFEAT':
        result = this._defeat(params);
        break;

      default:
        return null;
    }

    if (result) this.stats.played++;

    return result;
  }

  handleEvent(event, game = this.game, camera = this.camera) {
    if (!event) return null;

    this.game = game;
    this.camera = camera;

    const data = eventData(event);

    this.stats.events++;

    const key = eventKey(data);

    if (
      key === 'DIRECTOR_CUT' ||
      key === 'CHECKPOINT_LOAD' ||
      key === 'GAME_START'
    ) {
      this.stopLoops();

      this._cooldowns.clear();

      this._lastEventSequence = -1;

      if (key === 'GAME_START') {
        this._lastVictoryAt = -Infinity;
        this._lastBreakdownAt = -Infinity;
      }

      return null;
    }

    if (
      key === 'SCORE' ||
      key === 'ENCOUNTER_START' ||
      key === 'WAVE_START' ||
      key === 'PICKUP_SPAWN'
    ) return null;

    if (
      game?.paused ||
      !this.enabled
    ) return null;

    if (
      game?.mode === GAME.modes.TITLE &&
      (
        key === 'HERO_RESPAWN' ||
        key === 'ZONE_ENTER' ||
        key === 'HERO_LAND'
      )
    ) return null;

    const variation = variationForEvent(data);

    if (Number.isFinite(data.sequence)) {
      this._lastEventSequence = data.sequence;
    }

    return this.play(
      data,
      pointOf(data),
      data.intensity ?? 1,
      variation
    );
  }

  shot(params) {
    const friendly = params.friendly ??
      (
        params.ownerType === 'hero' ||
        params.id === 'HERO_SHOT'
      );

    const key = friendly
      ? 'heroShot'
      : 'enemyShot';

    if (!this._allow(key, params.priority)) {
      return null;
    }

    const voices = [];

    if (friendly) {
      voices.push(this._sweep(
        params,
        'heroFX',

        1741,
        537,

        0,
        0.079,
        0.113,

        {
          waveform: 'pulse',

          duty: 0.193,

          attack: 0.0017,
          decay: 0.027,

          sustain: 0.37,
          release: 0.031,

          filter: 'lowpass',

          filterStart: 7391,
          filterEnd: 2137,

          resonance: 0.79
        }
      ));

      voices.push(this._sweep(
        params,
        'heroFX',

        913,
        291,

        0.007,
        0.061,
        0.057,

        {
          waveform: 'triangle',

          sustain: 0.21,
          release: 0.039
        }
      ));

      voices.push(this._noise(
        params,
        'heroFX',

        0,
        0.021,
        0.073,

        {
          filter: 'highpass',

          cutoff: 3571 *
            params.brightness,

          decay: 0.013,

          sustain: 0.13,
          release: 0.017
        }
      ));
    } else {
      const sentry = params.enemyType === 'iris';

      const boss = params.ownerType === 'boss';

      const base = boss
        ? 417
        : sentry
          ? 971
          : 671;

      voices.push(this._sweep(
        params,
        'machineFX',

        base,
        base * (sentry ? 0.271 : 0.439),

        0,
        boss ? 0.173 : 0.117,
        boss ? 0.137 : 0.091,

        {
          waveform: sentry
            ? 'sawtooth'
            : 'pulse',

          duty: 0.371,

          filter: 'lowpass',

          filterStart: 4717,
          filterEnd: 1137,

          resonance: 1.19,

          sustain: 0.41,
          release: 0.039
        }
      ));

      voices.push(this._noise(
        params,
        'machineFX',

        0.003,
        0.039,
        0.041,

        {
          filter: 'bandpass',

          cutoff: 2137 *
            params.brightness,

          resonance: 1.37,

          release: 0.031
        }
      ));
    }

    this.stats.shots++;

    return voices;
  }

  impact(params) {
    const enemyHit = params.id === 'ENEMY_HIT';

    if (!this._allow(
      enemyHit ? 'enemyHit' : 'impact',
      params.priority
    )) return null;

    const material = String(
      params.material ??
      params.armor ??
      'metal'
    ).toLowerCase();

    const ceramic = material.includes('ivory') ||
      material.includes('ceramic');

    const ground = params.targetType === 'terrain' ||
      params.surfaceId != null;

    const voices = [];

    const base = ceramic
      ? 1793
      : ground
        ? 713
        : 1279;

    voices.push(this._sweep(
      params,
      'impactFX',

      base * 1.31,
      base * 0.71,

      0,
      0.039,
      enemyHit ? 0.039 : 0.071,

      {
        waveform: 'triangle',

        sustain: 0.17,
        release: 0.043
      }
    ));

    voices.push(this._noise(
      params,
      'impactFX',

      0,
      ground ? 0.071 : 0.043,
      enemyHit ? 0.039 : 0.081,

      {
        filter: 'bandpass',

        filterStart: ceramic ? 6731 : 4171,
        filterEnd: ceramic ? 3179 : 1371,

        resonance: 0.91,

        sustain: 0.21,
        release: 0.047
      }
    ));

    if (
      !enemyHit &&
      !ground &&
      params.applied
    ) {
      voices.push(this._pulse(
        params,
        'impactFX',

        base * 1.71,

        0.009,
        0.019,
        0.031,

        {
          duty: 0.119,

          decay: 0.013,
          sustain: 0.13,
          release: 0.037
        }
      ));
    }

    this.stats.impacts++;

    return voices;
  }

  footstep(params) {
    const key = params.id;

    const landing = key === 'HERO_LAND' ||
      key === 'LAND' ||
      key === 'LANDING';

    const jump = key === 'HERO_JUMP' ||
      key === 'JUMP';

    const mechanical = key === 'MACHINE_STEP';

    const cooldownKey = jump
      ? 'jump'
      : landing
        ? 'landing'
        : mechanical
          ? 'machineStep'
          : 'footstep';

    if (!this._allow(
      cooldownKey,
      params.priority,
      jump || landing ? 0.117 : null
    )) return null;

    const voices = [];

    if (jump) {
      voices.push(this._sweep(
        params,
        'heroFX',

        173,
        491,

        0,
        0.139,
        0.079,

        {
          waveform: 'triangle',

          attack: 0.007,

          sustain: 0.47,
          release: 0.071
        }
      ));

      voices.push(this._sweep(
        params,
        'heroFX',

        391,
        817,

        0.027,
        0.087,
        0.031,

        {
          waveform: 'pulse',
          duty: 0.171,

          sustain: 0.31,

          release: 0.051
        }
      ));

      voices.push(this._noise(
        params,
        'heroFX',

        0,
        0.091,
        0.047,

        {
          filter: 'highpass',

          cutoff: 1317,

          sustain: 0.19,

          release: 0.071
        }
      ));
    } else {
      const weight = landing
        ? 1.37
        : mechanical
          ? 0.91
          : 0.67;

      const base = mechanical
        ? 117
        : landing
          ? 91
          : 147;

      voices.push(this._sweep(
        params,
        mechanical ? 'machineFX' : 'heroFX',

        base * 1.71,
        base * 0.57,

        0,
        landing ? 0.109 : 0.057,
        0.089 * weight,

        {
          waveform: 'triangle',

          decay: 0.023,

          sustain: 0.21,

          release: landing ? 0.071 : 0.031
        }
      ));

      voices.push(this._noise(
        params,
        mechanical ? 'machineFX' : 'heroFX',

        0.003,
        landing ? 0.109 : 0.039,
        0.073 * weight,

        {
          filter: 'lowpass',

          filterStart: 2471,
          filterEnd: 517,

          sustain: 0.21,

          release: 0.039
        }
      ));

      const squeak = mechanical
        ? 571
        : 791;

      voices.push(this._sweep(
        params,
        mechanical ? 'machineFX' : 'heroFX',

        squeak,
        squeak * (
          params.variation.sign > 0
            ? 1.31
            : 0.79
        ),

        landing ? 0.047 : 0.019,

        landing ? 0.071 : 0.031,

        landing ? 0.043 : 0.017,

        {
          waveform: 'sine',

          sustain: 0.31,

          release: 0.037
        }
      ));

      if (landing) {
        voices.push(this._noise(
          params,
          'heroFX',

          0.039,
          0.119,
          0.037,

          {
            filter: 'bandpass',

            cutoff: 917,

            resonance: 0.47,

            release: 0.113
          }
        ));
      }
    }

    this.stats.steps++;

    return voices;
  }

  machine(params) {
    const key = params.id;

    const voices = [];

    if (
      key === 'ENEMY_DESTROYED' ||
      key === 'MACHINE_DESTROYED' ||
      key === 'ENEMY_DEATH'
    ) {
      if (!this._allow(
        'enemyDestroyed',
        params.priority
      )) return null;

      const rng = createRng(params.seed);

      for (let i = 0; i < 4; i++) {
        const base = rng.range(391, 1471);

        voices.push(this._sweep(
          params,
          'machineFX',

          base,
          base * rng.range(0.21, 0.53),

          i * 0.027,
          rng.range(0.071, 0.173),
          rng.range(0.031, 0.067),

          {
            waveform: i % 2
              ? 'triangle'
              : 'pulse',

            duty: rng.range(0.119, 0.371),

            pan: clamp(
              params.pan +
                rng.range(-0.23, 0.23),
              -1,
              1
            ),

            sustain: 0.31,

            release: 0.079
          }
        ));
      }

      voices.push(this._noise(
        params,
        'machineFX',

        0,
        0.157,
        0.119,

        {
          filter: 'bandpass',

          filterStart: 3917,
          filterEnd: 671,

          resonance: 0.91,

          release: 0.117
        }
      ));
    } else if (key === 'DRONE_DIVE') {
      if (!this._allow(
        'drone',
        params.priority
      )) return null;

      const endPan = clamp(
        -params.pan * 0.79,
        -0.91,
        0.91
      );

      voices.push(this._sweep(
        params,
        'machineFX',

        557,
        1731,

        0,
        0.231,
        0.073,

        {
          waveform: 'sawtooth',

          filter: 'bandpass',

          filterStart: 1391,
          filterEnd: 4937,

          resonance: 1.31,

          attack: 0.031,
          sustain: 0.71,
          release: 0.071,

          panEnd: endPan
        }
      ));

      voices.push(this._sweep(
        params,
        'machineFX',

        1731,
        317,

        0.203,
        0.279,
        0.067,

        {
          waveform: 'triangle',

          attack: 0.031,
          sustain: 0.47,

          release: 0.119,

          pan: endPan,

          panEnd: clamp(
            endPan * 1.31,
            -1,
            1
          )
        }
      ));

      voices.push(this._noise(
        params,
        'machineFX',

        0.071,
        0.317,
        0.071,

        {
          filter: 'bandpass',

          filterStart: 1917,
          filterEnd: 617,

          resonance: 0.57,

          attack: 0.079,

          sustain: 0.57,
          release: 0.139,

          panEnd: endPan
        }
      ));
    } else if (
      key === 'HATCH_OPEN' ||
      key === 'HATCH_CLOSE' ||
      key === 'HATCH' ||
      key === 'ENEMY_EMERGE' ||
      key === 'MACHINE_EMERGE'
    ) {
      if (!this._allow(
        'hatch',
        params.priority
      )) return null;

      const opening = key !== 'HATCH_CLOSE';

      voices.push(this._sweep(
        params,
        'machineFX',

        opening ? 137 : 391,
        opening ? 431 : 91,

        0,
        0.279,
        0.071,

        {
          waveform: 'sawtooth',

          filter: 'lowpass',

          filterStart: 971,
          filterEnd: 1837,

          attack: 0.013,

          sustain: 0.57,
          release: 0.057
        }
      ));

      voices.push(this._noise(
        params,
        'machineFX',

        0.013,
        0.239,
        0.079,

        {
          filter: 'bandpass',

          filterStart: 731,
          filterEnd: 2317,

          resonance: 1.17,

          attack: 0.031,

          sustain: 0.71,

          release: 0.091
        }
      ));

      voices.push(this._sweep(
        params,
        'machineFX',

        571,
        231,

        0.253,
        0.037,
        0.071,

        {
          waveform: 'triangle',

          release: 0.057
        }
      ));
    } else if (
      key === 'STEAM' ||
      key === 'VENT' ||
      key === 'STRUCTURE_STEAM'
    ) {
      if (!this._allow(
        'steam',
        params.priority
      )) return null;

      voices.push(this._noise(
        params,
        'machineFX',

        0,
        0.239,
        0.091,

        {
          filter: 'highpass',

          filterStart: 1371,
          filterEnd: 5711,

          attack: 0.013,

          sustain: 0.39,

          release: 0.171
        }
      ));
    } else if (key === 'POD_LAUNCH') {
      if (!this._allow(
        'pod',
        params.priority,
        0.079
      )) return null;

      voices.push(this._sweep(
        params,
        'machineFX',

        113,
        891,

        0,
        0.139,
        0.089,

        {
          waveform: 'pulse',

          duty: 0.331,

          sustain: 0.43,

          release: 0.071
        }
      ));
    } else {
      if (!this._allow(
        'telegraph',
        params.priority
      )) return null;

      const base = params.enemyType === 'iris'
        ? 891
        : params.enemyType === 'pendulum'
          ? 1171
          : 617;

      voices.push(this._pulse(
        params,
        'machineFX',

        base,

        0,
        0.057,
        0.043,

        {
          duty: 0.171,

          attack: 0.003,

          sustain: 0.57,

          release: 0.037
        }
      ));

      voices.push(this._pulse(
        params,
        'machineFX',

        base * 1.337,

        0.079,
        0.071,
        0.047,

        {
          duty: 0.237,

          sustain: 0.57,

          release: 0.039
        }
      ));
    }

    this.stats.machines++;

    return voices;
  }

  _warning(params) {
    if (!this._allow(
      'warning',
      params.priority,
      0.137
    )) return null;

    const duration = clamp(
      params.delay ??
        params.duration ??
        0.51,
      0.13,
      1.17
    );

    const voices = [];

    for (let i = 0; i < 3; i++) {
      voices.push(this._pulse(
        params,
        'machineFX',

        317 * pitchRatio(i * 3),

        duration * i / 3,

        0.039,
        0.041 + i * 0.009,

        {
          duty: 0.173,

          fixedDuration: true,

          release: 0.031
        }
      ));
    }

    voices.push(this._sweep(
      params,
      'eruptionFX',

      51,
      139,

      0,
      duration,
      0.043,

      {
        waveform: 'triangle',

        attack: 0.071,

        sustain: 0.73,

        fixedDuration: true,

        release: 0.031
      }
    ));

    return voices;
  }

  explosion(params) {
    const final = Boolean(
      params.final ||
      params.id === 'BOSS_EXPLOSION'
    );

    if (
      params.id === 'HAZARD_TRIGGER' &&
      params.visual !== false
    ) {
      return null;
    }

    const radius = Math.max(
      1,
      finite(
        params.radius ??
        params.maxRadius,
        final ? 331 : 91
      )
    );

    const size = clamp(
      radius / 113,
      0.43,
      2.71
    );

    const large = size > 1.31;

    const key = final
      ? 'bossExplosion'
      : large
        ? 'explosion'
        : 'smallExplosion';

    if (!this._allow(key, params.priority)) {
      return null;
    }

    const voices = [];

    const weight = clamp(
      Math.sqrt(size),
      0.71,
      1.57
    );

    const scale = final ? 1.79 : large ? 1.19 : 1;

    const base = final
      ? 97
      : large
        ? 127
        : 173;

    voices.push(this._sweep(
      params,
      'eruptionFX',

      base * 1.31,
      final ? 23 : 37,

      0,
      0.231 * scale,
      0.217 * weight,

      {
        waveform: 'sine',

        attack: 0.003,

        bendTime: 0.157 * scale,

        decay: 0.079,

        sustain: 0.57,

        release: 0.239 * scale
      }
    ));

    voices.push(this._sweep(
      params,
      'eruptionFX',

      base * 2.13,
      61,

      0.007,
      0.171 * scale,
      0.117 * weight,

      {
        waveform: 'triangle',

        filter: 'lowpass',

        filterStart: 1537,
        filterEnd: 213,

        sustain: 0.39,

        release: 0.139 * scale
      }
    ));

    voices.push(this._noise(
      params,
      'eruptionFX',

      0,
      0.139 * scale,
      0.231 * weight,

      {
        filter: 'lowpass',

        filterStart: 7913,
        filterEnd: 971,

        resonance: 0.73,

        attack: 0.0013,
        decay: 0.039,

        sustain: 0.43,
        release: 0.171 * scale
      }
    ));

    voices.push(this._noise(
      params,
      'eruptionFX',

      0.031,
      0.391 * scale,
      0.173 * weight,

      {
        filter: 'lowpass',

        filterStart: 1471,
        filterEnd: 173,

        resonance: 1.19,

        playbackRate: 0.79,

        rateEnd: 0.39,

        attack: 0.031,
        decay: 0.139,

        sustain: 0.47,

        release: 0.317 * scale
      }
    ));

    const rng = createRng(
      hash32(params.seed ^ 0xe117)
    );

    const fragments = final ? 11 : large ? 5 : 3;

    for (let i = 0; i < fragments; i++) {
      const delay = rng.range(
        0.057,
        final ? 1.17 : 0.371
      );

      const frequency = rng.range(
        771,
        4931
      );

      const pan = clamp(
        params.pan +
        rng.range(
          final ? -0.71 : -0.29,
          final ? 0.71 : 0.29
        ),
        -1,
        1
      );

      voices.push(this._noise(
        params,
        'impactFX',

        delay,
        rng.range(0.017, 0.071),
        rng.range(0.031, 0.071),

        {
          pan,

          filter: 'bandpass',

          cutoff: frequency,

          resonance: rng.range(0.71, 2.71),

          sustain: 0.17,

          release: rng.range(0.031, 0.109)
        }
      ));
    }

    if (final) {
      for (let i = 0; i < 3; i++) {
        voices.push(this._sweep(
          params,
          'bossFX',

          113 - i * 17,
          29 + i * 3,

          0.173 + i * 0.231,

          0.671,
          0.139,

          {
            waveform: 'sine',

            attack: 0.039,

            sustain: 0.43,

            release: 0.413,

            pan: (i - 1) * 0.31
          }
        ));
      }

      voices.push(this._noise(
        params,
        'bossFX',

        0.119,
        1.17,
        0.173,

        {
          filter: 'lowpass',

          filterStart: 2713,
          filterEnd: 139,

          resonance: 0.79,

          attack: 0.071,

          sustain: 0.43,

          release: 0.731
        }
      ));
    }

    this.stats.explosions++;

    return voices;
  }

  towerCollapse(params) {
    const section = (
      params.id === 'STRUCTURE_BREAK' ||
      params.id === 'BUILDING_BREAK' ||
      params.id === 'TOWER_SECTION_BREAK' ||
      params.id === 'TOWER_SECTION_COLLAPSE' ||
      params.id === 'RUBBLE' ||
      params.id === 'DEBRIS'
    );

    const cascade = params.id === 'TOWER_CASCADE' ||
      params.id === 'CASCADE_START';

    if (!this._allow(
      section ? 'rubble' : 'towerCollapse',
      params.priority
    )) return null;

    const voices = [];

    const rng = createRng(
      hash32(params.seed ^ 0x7319)
    );

    if (section) {
      voices.push(this._noise(
        params,
        'machineFX',

        0,
        0.173,
        0.119,

        {
          filter: 'bandpass',

          filterStart: 2171,
          filterEnd: 451,

          resonance: 0.73,

          sustain: 0.37,

          release: 0.139
        }
      ));

      for (let i = 0; i < 3; i++) {
        const hz = rng.range(173, 891);

        voices.push(this._sweep(
          params,
          'impactFX',

          hz,
          hz * 0.39,

          i * 0.037,
          0.071,
          0.047,

          {
            waveform: 'triangle',

            sustain: 0.21,

            release: 0.079
          }
        ));
      }

      return voices;
    }

    voices.push(this._sweep(
      params,
      'eruptionFX',

      cascade ? 117 : 89,
      29,

      0,
      1.137,
      0.173,

      {
        waveform: 'triangle',

        attack: 0.037,

        sustain: 0.71,

        release: 0.471
      }
    ));

    voices.push(this._noise(
      params,
      'eruptionFX',

      0,
      1.39,
      0.217,

      {
        filter: 'lowpass',

        filterStart: 913,
        filterEnd: 137,

        resonance: 1.17,

        attack: 0.071,

        decay: 0.317,

        sustain: 0.57,

        release: 0.49
      }
    ));

    for (let i = 0; i < 9; i++) {
      const offset = i * 0.139 +
        rng.range(0, 0.037);

      const pan = clamp(
        params.pan +
        rng.range(-0.39, 0.39),
        -1,
        1
      );

      voices.push(this._noise(
        params,
        'impactFX',

        offset,

        rng.range(0.071, 0.217),

        rng.range(0.057, 0.119),

        {
          pan,

          filter: 'bandpass',

          filterStart: rng.range(971, 3719),
          filterEnd: rng.range(137, 717),

          resonance: rng.range(0.57, 1.79),

          sustain: 0.29,

          release: 0.139
        }
      ));
    }

    return voices;
  }

  platformMotor(params) {
    const stopping = params.id === 'PLATFORM_STOP' ||
      params.id === 'LIFT_STOP';

    const starting = params.id === 'PLATFORM_START' ||
      params.id === 'LIFT_START';

    const voices = [];

    if (starting || stopping) {
      if (!this._allow(
        stopping ? 'platformStop' : 'platformStart',
        params.priority
      )) return null;

      voices.push(this._sweep(
        params,
        'ambience',

        stopping ? 217 : 57,
        stopping ? 51 : 217,

        0,
        0.31,
        0.093,

        {
          waveform: 'triangle',

          attack: 0.019,

          sustain: 0.57,

          release: 0.117
        }
      ));

      voices.push(this._noise(
        params,
        'machineFX',

        0,
        0.173,
        0.071,

        {
          filter: 'bandpass',

          filterStart: stopping ? 1171 : 317,
          filterEnd: stopping ? 317 : 1171,

          resonance: 1.31,

          sustain: 0.39,

          release: 0.117
        }
      ));

      return voices;
    }

    const speed = clamp(
      finite(params.speed, 0),
      0,
      491
    );

    const frequency = 61 +
      speed * 0.117;

    voices.push(this._sweep(
      params,
      'ambience',

      frequency,
      frequency * 1.017,

      0,
      0.239,
      0.043,

      {
        waveform: 'triangle',

        attack: 0.071,

        decay: 0.057,

        sustain: 0.87,

        release: 0.091,

        priority: 1,

        tag: 'platformMotor'
      }
    ));

    voices.push(this._pulse(
      params,
      'ambience',

      frequency * 2.97,

      0,
      0.197,
      0.013,

      {
        duty: 0.137,

        filter: 'lowpass',

        cutoff: 913,

        attack: 0.057,

        sustain: 0.71,

        release: 0.071,

        priority: 1,

        tag: 'platformMotor'
      }
    ));

    this.stats.motorPulses++;

    return voices;
  }

  bossRise(params) {
    if (!this._allow(
      'bossRise',
      Math.max(9, params.priority)
    )) return null;

    const voices = [];

    const rng = createRng(params.seed);

    voices.push(this._sweep(
      params,
      'bossFX',

      31,
      103,

      0,
      1.73,
      0.217,

      {
        waveform: 'sine',

        attack: 0.089,

        decay: 0.43,

        sustain: 0.83,

        release: 0.439,

        fixedPitch: true
      }
    ));

    voices.push(this._sweep(
      params,
      'bossFX',

      71,
      239,

      0.139,
      1.47,
      0.113,

      {
        waveform: 'sawtooth',

        filter: 'lowpass',

        filterStart: 217,
        filterEnd: 1537,

        resonance: 1.71,

        attack: 0.173,

        sustain: 0.71,

        release: 0.391
      }
    ));

    for (const side of [-1, 1]) {
      voices.push(this._noise(
        params,
        'bossFX',

        side < 0 ? 0 : 0.093,
        0.971,
        0.171,

        {
          pan: side * 0.47,

          filter: 'bandpass',

          filterStart: 317,
          filterEnd: 2371,

          resonance: 0.79,

          attack: 0.071,

          sustain: 0.47,

          release: 0.51
        }
      ));
    }

    for (let i = 0; i < 7; i++) {
      const offset = 0.117 +
        i * 0.213;

      voices.push(this._sweep(
        params,
        'machineFX',

        rng.range(213, 417),
        rng.range(51, 113),

        offset,
        0.107,
        0.093,

        {
          waveform: 'triangle',

          pan: i % 2 ? 0.31 : -0.31,

          sustain: 0.31,

          release: 0.117
        }
      ));

      voices.push(this._noise(
        params,
        'machineFX',

        offset + 0.007,
        0.073,
        0.071,

        {
          filter: 'bandpass',

          cutoff: rng.range(717, 2137),

          resonance: 0.91,

          release: 0.079
        }
      ));
    }

    const chord = [40, 47, 52, 55];

    for (let i = 0; i < chord.length; i++) {
      const hz = noteFrequency(chord[i]);

      voices.push(this._sweep(
        params,
        'bossFX',

        hz * 0.89,
        hz,

        1.19 + i * 0.057,

        0.579,
        0.043,

        {
          waveform: 'pulse',

          duty: 0.317,

          fixedPitch: true,

          filter: 'lowpass',

          cutoff: 1731,

          attack: 0.071,

          sustain: 0.67,

          release: 0.391
        }
      ));
    }

    this.stats.bossSounds++;

    return voices;
  }

  energySweep(params) {
    const warning = params.id === 'BOSS_TELEGRAPH' ||
      params.id === 'BOSS_PATTERN' ||
      params.id === 'BOSS_PATTERN_START' ||
      params.warning;

    const impact = params.id === 'BOSS_BEAM_IMPACT';

    if (!this._allow(
      warning ? 'beamWarning' : 'beam',
      params.priority
    )) return null;

    const voices = [];

    if (impact) {
      voices.push(this._noise(
        params,
        'bossFX',

        0,
        0.173,
        0.173,

        {
          filter: 'bandpass',

          filterStart: 4717,
          filterEnd: 517,

          resonance: 1.19,

          sustain: 0.37,

          release: 0.171
        }
      ));

      voices.push(this._sweep(
        params,
        'bossFX',

        371,
        71,

        0,
        0.117,
        0.113,

        {
          waveform: 'triangle',

          sustain: 0.31,

          release: 0.117
        }
      ));

      return voices;
    }

    const duration = clamp(
      finite(
        warning
          ? params.telegraph ??
            params.warningDuration ??
            params.duration
          : params.activeDuration ??
            params.duration,
        warning ? 0.53 : 0.671
      ),
      0.071,
      2.39
    );

    if (warning) {
      voices.push(this._sweep(
        params,
        'bossFX',

        217,
        1731,

        0,
        duration,
        0.079,

        {
          waveform: 'triangle',

          attack: 0.039,

          sustain: 0.91,

          release: 0.039
        }
      ));

      for (let i = 0; i < 4; i++) {
        voices.push(this._pulse(
          params,
          'bossFX',

          617 + i * 137,

          duration * i / 4,

          0.031,
          0.039,

          {
            duty: 0.117,

            release: 0.023
          }
        ));
      }
    } else {
      const direction = params.direction?.x ??
        (
          typeof params.direction === 'number'
            ? params.direction
            : params.variation.sign
        );

      const pan = direction > 0 ? -0.53 : 0.53;

      voices.push(this._sweep(
        params,
        'bossFX',

        1731,
        391,

        0,
        duration,
        0.113,

        {
          waveform: 'sawtooth',

          filter: 'bandpass',

          filterStart: 4717,
          filterEnd: 971,

          resonance: 1.71,

          attack: 0.013,

          sustain: 0.71,

          release: 0.091,

          pan,
          panEnd: -pan
        }
      ));

      voices.push(this._sweep(
        params,
        'bossFX',

        317,
        97,

        0.007,
        duration * 0.97,
        0.139,

        {
          waveform: 'triangle',

          attack: 0.017,

          sustain: 0.79,

          release: 0.139,

          pan: pan * 0.39,

          panEnd: -pan * 0.39
        }
      ));

      voices.push(this._noise(
        params,
        'bossFX',

        0,
        duration,
        0.093,

        {
          filter: 'bandpass',

          filterStart: 5137,
          filterEnd: 1731,

          resonance: 1.31,

          attack: 0.009,

          sustain: 0.79,

          release: 0.071,

          pan,
          panEnd: -pan
        }
      ));
    }

    this.stats.bossSounds++;

    return voices;
  }

  bossBreakdown(params) {
    const heart = params.id === 'BOSS_HEART_OPEN';

    const component = params.id === 'BOSS_COMPONENT_BREAK' ||
      params.id === 'BOSS_ARMOR_BREAK';

    const defeated = params.id === 'BOSS_DEFEATED';

    if (defeated) {
      this._bossHum.active = false;

      this.synth.releaseVoices(
        'bossHum',
        0.071
      );

      return null;
    }

    const key = heart
      ? 'heart'
      : component
        ? 'componentBreak'
        : 'bossBreakdown';

    if (!this._allow(
      key,
      params.priority,
      component ? 0.071 : null
    )) return null;

    const voices = [];

    if (heart) {
      const notes = [52, 59, 64, 67, 71];

      for (let i = 0; i < notes.length; i++) {
        voices.push(this._pulse(
          params,
          'bossFX',

          noteFrequency(notes[i]),

          i * 0.037,
          0.137,
          0.053,

          {
            duty: 0.193,

            fixedPitch: true,

            sustain: 0.57,

            release: 0.139,

            pan: (i - 2) * 0.117
          }
        ));
      }

      voices.push(this._sweep(
        params,
        'bossFX',

        173,
        791,

        0,
        0.391,
        0.093,

        {
          waveform: 'triangle',

          attack: 0.039,

          sustain: 0.71,

          release: 0.217
        }
      ));
    } else if (component) {
      const rng = createRng(params.seed);

      for (let i = 0; i < 5; i++) {
        const hz = rng.range(173, 1371);

        voices.push(this._sweep(
          params,
          'bossFX',

          hz * 1.37,
          hz * 0.31,

          i * 0.031,

          rng.range(0.091, 0.217),

          rng.range(0.037, 0.079),

          {
            waveform: i % 2
              ? 'pulse'
              : 'triangle',

            duty: 0.193,

            pan: clamp(
              params.pan +
              rng.range(-0.31, 0.31),
              -1,
              1
            ),

            sustain: 0.31,

            release: 0.139
          }
        ));
      }

      voices.push(this._noise(
        params,
        'bossFX',

        0,
        0.239,
        0.173,

        {
          filter: 'lowpass',

          filterStart: 4717,
          filterEnd: 391,

          resonance: 1.19,

          sustain: 0.39,

          release: 0.217
        }
      ));
    } else {
      this._lastBreakdownAt = this.synth.time;

      this._bossHum.active = false;

      this.synth.releaseVoices(
        'bossHum',
        0.091
      );

      voices.push(this._sweep(
        params,
        'bossFX',

        291,
        31,

        0,
        1.31,
        0.173,

        {
          waveform: 'sawtooth',

          filter: 'lowpass',

          filterStart: 2171,
          filterEnd: 173,

          resonance: 1.73,

          attack: 0.013,

          sustain: 0.71,

          release: 0.391
        }
      ));

      voices.push(this._noise(
        params,
        'bossFX',

        0,
        1.17,
        0.173,

        {
          filter: 'bandpass',

          filterStart: 1171,
          filterEnd: 137,

          resonance: 0.91,

          attack: 0.057,

          sustain: 0.67,

          release: 0.471
        }
      ));

      const rng = createRng(params.seed);

      for (let i = 0; i < 8; i++) {
        const delay = i * 0.137;

        voices.push(this._sweep(
          params,
          'bossFX',

          rng.range(347, 1171),
          rng.range(57, 217),

          delay,

          rng.range(0.071, 0.231),

          0.071,

          {
            waveform: 'pulse',

            duty: rng.range(0.137, 0.371),

            pan: rng.range(-0.61, 0.61),

            sustain: 0.37,

            release: 0.137
          }
        ));
      }
    }

    this.stats.bossSounds++;

    return voices;
  }

  _heroReaction(params) {
    const key = params.id;

    const respawn = key === 'HERO_RESPAWN';

    const death = key === 'HERO_DEATH' ||
      key === 'LIFE_LOST';

    const cooldown = death
      ? 'heroDeath'
      : respawn
        ? 'heroRespawn'
        : 'heroHit';

    if (!this._allow(
      cooldown,
      params.priority,
      death ? 0.51 : 0.139
    )) return null;

    const voices = [];

    if (respawn) {
      const notes = [52, 59, 64, 71];

      for (let i = 0; i < notes.length; i++) {
        voices.push(this._pulse(
          params,
          'heroFX',

          noteFrequency(notes[i]),

          i * 0.043,
          0.091,
          0.057,

          {
            fixedPitch: true,

            duty: 0.217,

            sustain: 0.57,

            release: 0.091
          }
        ));
      }

      return voices;
    }

    voices.push(this._sweep(
      params,
      'heroFX',

      death ? 713 : 391,
      death ? 57 : 139,

      0,
      death ? 0.573 : 0.139,
      0.139,

      {
        waveform: 'pulse',

        duty: 0.317,

        filter: 'lowpass',

        cutoff: 3179,

        sustain: 0.47,

        release: death ? 0.239 : 0.071
      }
    ));

    voices.push(this._noise(
      params,
      'impactFX',

      0,
      death ? 0.31 : 0.117,
      0.119,

      {
        filter: 'bandpass',

        filterStart: 3917,
        filterEnd: 391,

        resonance: 0.79,

        sustain: 0.31,

        release: 0.139
      }
    ));

    if (death) {
      const notes = [64, 59, 55, 52, 47, 40];

      for (let i = 0; i < notes.length; i++) {
        voices.push(this._pulse(
          params,
          'heroFX',

          noteFrequency(notes[i]),

          0.057 + i * 0.079,

          0.091,
          0.071,

          {
            fixedPitch: true,

            duty: 0.19,

            release: 0.109
          }
        ));
      }
    }

    return voices;
  }

  _reward(params) {
    const extraLife = params.id === 'EXTRA_LIFE';

    const checkpoint = params.id === 'CHECKPOINT' ||
      params.id === 'ZONE_ENTER';

    if (
      checkpoint &&
      this.game?.directorActive
    ) return null;

    if (!this._allow(
      extraLife ? 'extraLife' : 'reward',
      params.priority,
      extraLife ? 0.39 : 0.113
    )) return null;

    const notes = extraLife
      ? [64, 67, 71, 76, 79, 83]
      : checkpoint
        ? [52, 59, 64, 71]
        : params.pickupType === 'energy'
          ? [71, 76, 79]
          : [76, 83];

    const voices = [];

    for (let i = 0; i < notes.length; i++) {
      voices.push(this._pulse(
        params,
        'interfaceFX',

        noteFrequency(notes[i]),

        i * (extraLife ? 0.057 : 0.043),

        0.079,

        extraLife ? 0.079 : 0.057,

        {
          fixedPitch: true,
          fixedDuration: true,

          duty: 0.193,

          attack: 0.003,

          sustain: 0.53,

          release: 0.091,

          pan: clamp(
            params.pan * 0.57 +
              (i % 2 ? 0.117 : -0.117),
            -1,
            1
          )
        }
      ));
    }

    return voices;
  }

  victory(params = null) {
    params = params ??
      this._parameters(
        'VICTORY',
        null,
        1,
        null,
        { priority: 10 }
      );

    if (!this._allow(
      'victory',
      10
    )) return null;

    this._lastVictoryAt = this.synth.time;

    this.stopLoops();

    const voices = [];

    const beat = 60 / 168;

    const notes = [
      { note: 64, at: 0, length: 0.43 },
      { note: 71, at: 0.5, length: 0.43 },
      { note: 76, at: 1, length: 0.71 },
      { note: 79, at: 1.75, length: 0.23 },
      { note: 83, at: 2, length: 0.53 },
      { note: 86, at: 2.5, length: 0.43 },
      { note: 88, at: 3, length: 1.53 }
    ];

    const centered = {
      ...params,

      pan: 0,
      pitch: 1,

      gain: clamp(
        params.gain,
        0.67,
        1.17
      ),

      durationScale: 1,

      priority: 10
    };

    for (const event of notes) {
      voices.push(this._pulse(
        centered,
        'interfaceFX',

        noteFrequency(event.note),

        event.at * beat,

        event.length * beat,

        0.089,

        {
          fixedPitch: true,
          fixedDuration: true,

          duty: 0.237,

          attack: 0.007,
          decay: 0.043,

          sustain: 0.67,

          release: 0.139,

          vibratoDepth: event.length > 1
            ? 13
            : 0,

          vibratoRate: 5.71
        }
      ));
    }

    for (const note of [52, 59, 64, 67, 71]) {
      voices.push(this._sweep(
        centered,
        'interfaceFX',

        noteFrequency(note),
        noteFrequency(note),

        beat * 3,
        beat * 1.57,

        0.037,

        {
          waveform: 'triangle',

          fixedPitch: true,
          fixedDuration: true,

          attack: 0.019,

          sustain: 0.71,

          release: 0.317
        }
      ));
    }

    return voices;
  }

  _defeat(params) {
    if (!this._allow(
      'defeat',
      9
    )) return null;

    this.stopLoops();

    const voices = [];

    const notes = [64, 62, 59, 55, 52, 47, 40];

    for (let i = 0; i < notes.length; i++) {
      voices.push(this._pulse(
        params,
        'interfaceFX',

        noteFrequency(notes[i]),

        i * 0.137,

        i === notes.length - 1
          ? 0.53
          : 0.139,

        0.071,

        {
          fixedPitch: true,
          fixedDuration: true,

          duty: 0.317,

          attack: 0.007,

          sustain: 0.61,

          release: 0.157,

          pan: 0
        }
      ));
    }

    return voices;
  }

  _updateMotor(game, camera, dt) {
    const hero = heroOf(game);

    const motor = this._motor;

    const id = hero?.platformId ??
      (
        hero?.grounded &&
        game?._movingById?.has(hero.supportId)
          ? hero.supportId
          : null
      );

    const platform = id != null
      ? game.setpieces?.getPlatform?.(id)
      : null;

    const surface = platform?.surface ??
      game?._movingById?.get(
        hero?.supportId
      );

    const riding = Boolean(
      hero &&
      hero.grounded &&
      !hero.dead &&
      id != null &&
      surface
    );

    const now = this.synth.time;

    if (riding && !motor.active) {
      motor.active = true;

      motor.platformId = id;
      motor.nextTime = now;

      this.play(
        'platformStart',
        hero,
        0.71
      );
    } else if (!riding && motor.active) {
      motor.active = false;

      this.play(
        'platformStop',
        hero,
        0.57
      );

      this.synth.releaseVoices(
        'platformMotor',
        0.079
      );

      motor.platformId = null;
    }

    const velocity = riding
      ? Math.hypot(
        surface.vx ??
          platform?.vx ??
          hero.platformVelocityX ??
          0,

        surface.vy ??
          platform?.vy ??
          hero.platformVelocityY ??
          0
      )
      : 0;

    motor.speed = damp(
      motor.speed,
      velocity,
      7.1,
      dt
    );

    motor.gain = damp(
      motor.gain,
      riding
        ? 0.39 +
          saturate(motor.speed / 317) * 0.47
        : 0,
      5.71,
      dt
    );

    if (
      !riding ||
      motor.gain < 0.031 ||
      now < motor.nextTime
    ) return;

    const point = {
      x: surface.centerX ??
        (surface.left ?? hero.x) +
          (surface.width ?? 0) * 0.5,

      y: surface.top ?? hero.y
    };

    const spatial = spatialParameters(
      point,
      camera
    );

    motor.pan = spatial.pan;

    const params = this._parameters(
      'PLATFORM_MOTOR',
      point,
      motor.gain,
      {
        seed: hash32(
          this.seed ^ Math.floor(now * 7)
        ),

        pitch: 1,
        gain: 1,

        duration: 1,
        brightness: 1,

        pan: 0
      },
      {
        speed: motor.speed,
        priority: 1
      }
    );

    motor.voices = this.platformMotor(
      params
    ) ?? [];

    motor.nextTime = now + 0.173;
  }

  _updateBossHum(game, camera, dt) {
    const boss = game?.bossController?.entity ??
      game?.boss?.entity ??
      game?.bossEntity;

    const hum = this._bossHum;

    const active = Boolean(
      boss &&
      boss.active !== false &&
      !boss.dying &&
      !boss.defeated &&
      boss.state !== 'hidden' &&
      boss.state !== 'collapsing' &&
      !game.victory
    );

    const now = this.synth.time;

    if (active && !hum.active) {
      hum.active = true;
      hum.nextTime = now;
    } else if (!active && hum.active) {
      hum.active = false;

      this.synth.releaseVoices(
        'bossHum',
        0.137
      );
    }

    hum.gain = damp(
      hum.gain,
      active
        ? boss.heartExposed
          ? 0.79
          : 0.49
        : 0,
      3.71,
      dt
    );

    if (
      !active ||
      hum.gain < 0.031 ||
      now < hum.nextTime
    ) return;

    const point = {
      x: boss.x,

      y: boss.eyeY ??
        (boss.floorY ?? boss.y) - 217
    };

    const spatial = spatialParameters(
      point,
      camera
    );

    hum.pan = spatial.pan;

    const params = this._parameters(
      'BOSS_HUM',
      point,
      hum.gain,
      {
        seed: hash32(
          this.seed ^ Math.floor(now * 3)
        ),

        pitch: 1,
        gain: 1,

        duration: 1,
        brightness: 1,

        pan: 0
      },
      { priority: 1 }
    );

    const phase = clamp(
      boss.phaseIndex ?? 0,
      0,
      4
    );

    const base = 41.2034 *
      (1 + phase * 0.039);

    const voices = [];

    voices.push(this._sweep(
      params,
      'ambience',

      base,
      base * 1.017,

      0,
      0.497,
      0.071,

      {
        waveform: 'sine',

        fixedPitch: true,
        fixedDuration: true,

        attack: 0.137,

        decay: 0.117,

        sustain: 0.87,

        release: 0.173,

        tag: 'bossHum',

        priority: 1
      }
    ));

    voices.push(this._sweep(
      params,
      'ambience',

      base * 2.991,
      base * 3.017,

      0,
      0.471,
      0.027,

      {
        waveform: 'triangle',

        fixedPitch: true,
        fixedDuration: true,

        attack: 0.117,

        sustain: 0.71,

        release: 0.173,

        tag: 'bossHum',

        priority: 1
      }
    ));

    if (boss.heartExposed) {
      voices.push(this._pulse(
        params,
        'ambience',

        329.628,

        0,
        0.317,
        0.023,

        {
          duty: 0.137,

          fixedPitch: true,

          filter: 'lowpass',

          cutoff: 1371,

          attack: 0.079,

          sustain: 0.61,

          release: 0.139,

          tag: 'bossHum',

          priority: 1
        }
      ));
    }

    hum.voices = voices;

    hum.nextTime = now + 0.391;
  }

  update(game, camera = this.camera, dt = STEP) {
    this.game = game;
    this.camera = camera;

    if (!game) return;

    if (
      !this.enabled ||
      !this.initialize() ||
      !this.synth.running ||
      this.synth.muted
    ) return;

    if (game.paused) {
      this.stopLoops();
      return;
    }

    const step = clamp(
      finite(dt, STEP),
      0,
      0.137
    );

    if (
      this._lastTick >= 0 &&
      game.tick < this._lastTick
    ) {
      this.stopLoops();

      this._cooldowns.clear();

      this._lastBossState = null;
    }

    if (
      this._lastZone !== null &&
      this._lastZone !== game.zoneId
    ) {
      this.stopLoops();
    }

    this._lastTick = game.tick;
    this._lastZone = game.zoneId;

    this.time += step;

    if (
      game.mode === GAME.modes.TITLE ||
      game.defeat ||
      game.victory
    ) {
      if (
        this._motor.active ||
        this._bossHum.active
      ) {
        this.stopLoops();
      }

      if (
        game.victory &&
        this._lastVictoryAt === -Infinity
      ) {
        this.victory();
      }

      return;
    }

    this._updateMotor(game, camera, step);

    this._updateBossHum(game, camera, step);

    const boss = game.bossController?.entity ??
      game.boss?.entity;

    this._lastBossState = boss?.state ?? null;

    if (this._cooldowns.size > 137) {
      const now = this.synth.time;

      for (const [key, last] of this._cooldowns) {
        if (now - last > 3.71) {
          this._cooldowns.delete(key);
        }
      }
    }

    for (const voice of this._loops) {
      if (
        !voice ||
        voice.disposed ||
        voice.end < this.synth.time
      ) {
        this._loops.delete(voice);
      }
    }
  }

  stopLoops() {
    if (this.synth.available) {
      this.synth.releaseVoices(
        'platformMotor',
        0.057
      );

      this.synth.releaseVoices(
        'bossHum',
        0.079
      );
    }

    for (const voice of this._loops) {
      if (voice && !voice.disposed) {
        voice.stop?.(
          this.synth.time,
          0.057
        );
      }
    }

    this._loops.clear();

    this._motor.active = false;
    this._motor.platformId = null;

    this._motor.nextTime = 0;
    this._motor.speed = 0;
    this._motor.gain = 0;

    this._motor.voices.length = 0;

    this._bossHum.active = false;

    this._bossHum.nextTime = 0;
    this._bossHum.gain = 0;

    this._bossHum.voices.length = 0;

    return this;
  }

  reset() {
    this.stopLoops();

    if (this.synth.available) {
      this.synth.stopScheduled(
        this.synth.time,
        'effects'
      );

      this.synth.releaseVoices(
        'effects',
        0.031
      );
    }

    this.time = 0;

    this._serial = 0;

    this._cooldowns.clear();

    this._windowStart = 0;
    this._windowCount = 0;

    this._lastTick = -1;
    this._lastZone = null;

    this._lastBossState = null;

    this._lastEventSequence = -1;

    this._lastVictoryAt = -Infinity;
    this._lastBreakdownAt = -Infinity;

    for (const key of Object.keys(this.stats)) {
      this.stats[key] = 0;
    }

    return this;
  }
}

export const SOUND_PRIORITIES = PRIORITIES;
export const SOUND_COOLDOWNS = COOLDOWNS;