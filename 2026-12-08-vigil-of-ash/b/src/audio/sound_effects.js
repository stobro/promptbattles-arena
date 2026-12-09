/**
 * Procedural 16-bit Gothic Horror Web Audio Sound Effects Generator.
 */

import { clamp } from '../utils/math.js';
import { midiToFreq } from './synth_instruments.js';

export const SFX_IDS = {
  WHIP_SWING: 'WHIP_SWING',
  WHIP_HIT: 'WHIP_HIT',
  WHIP_HIT_ARMOUR: 'WHIP_HIT_ARMOUR',
  BRANDISH_SPIN: 'BRANDISH_SPIN',
  DEFLECT: 'DEFLECT',
  GRAPPLE_LATCH: 'GRAPPLE_LATCH',
  GRAPPLE_SWING: 'GRAPPLE_SWING',
  HUNTER_JUMP: 'HUNTER_JUMP',
  HUNTER_LAND: 'HUNTER_LAND',
  HUNTER_STEP: 'HUNTER_STEP',
  HUNTER_HURT: 'HUNTER_HURT',

  SUB_DAGGER: 'SUB_DAGGER',
  SUB_AXE: 'SUB_AXE',
  SUB_HOLY_WATER: 'SUB_HOLY_WATER',
  HOLY_FLAME: 'HOLY_FLAME',
  SUB_CROSS: 'SUB_CROSS',
  HOLY_RELIC: 'HOLY_RELIC',

  CANDLE_BREAK: 'CANDLE_BREAK',
  PICKUP_HEART: 'PICKUP_HEART',
  PICKUP_LARGE_HEART: 'PICKUP_LARGE_HEART',
  PICKUP_SUBWEAPON: 'PICKUP_SUBWEAPON',
  PICKUP_MEAT: 'PICKUP_MEAT',
  PICKUP_ORB: 'PICKUP_ORB',

  BONE_COLLAPSE: 'BONE_COLLAPSE',
  GARGOYLE_WING: 'GARGOYLE_WING',
  GARGOYLE_SHATTER: 'GARGOYLE_SHATTER',
  KNIGHT_LUNGE: 'KNIGHT_LUNGE',
  ARMOUR_STEP: 'ARMOUR_STEP',
  ARMOUR_CLEAVE: 'ARMOUR_CLEAVE',
  ARMOUR_EXPLODE: 'ARMOUR_EXPLODE',
  SPIDER_DROP: 'SPIDER_DROP',
  SPIDER_SPIT: 'SPIDER_SPIT',

  BRIDGE_CRUMBLE: 'BRIDGE_CRUMBLE',
  WALL_BREAK: 'WALL_BREAK',
  WATER_SPLASH: 'WATER_SPLASH',
  THUNDER: 'THUNDER',

  GLASS_SHATTER: 'GLASS_SHATTER',
  BOSS_ROAR: 'BOSS_ROAR',
  BOSS_TELEPORT: 'BOSS_TELEPORT',
  BOSS_PILLAR: 'BOSS_PILLAR',
  BOSS_TRANSFORM: 'BOSS_TRANSFORM',
  BOSS_DEATH: 'BOSS_DEATH',
  UI_PAUSE: 'UI_PAUSE'
};

export class SoundEffects {
  constructor(ctx, destination) {
    this.ctx = ctx;
    this.destination = destination;
    this.noiseBuffer = this._buildNoiseBuffer();
  }

  _buildNoiseBuffer() {
    if (!this.ctx) return null;
    const len = Math.floor(this.ctx.sampleRate * 0.9);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.round((Math.random() * 2 - 1) * 16) / 16;
    }
    return buf;
  }

  play(sfxId, pan = 0, volume = 1.0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const vol = clamp(volume, 0.05, 1.0);

    switch (sfxId) {
      case SFX_IDS.WHIP_SWING:
      case SFX_IDS.BRANDISH_SPIN:
        this._playNoiseSweep(t, 1800, 320, 0.11, vol * 0.35);
        this._playToneSweep(t, 'triangle', 420, 140, 0.09, vol * 0.22);
        break;

      case SFX_IDS.WHIP_HIT:
        this._playNoiseSweep(t, 2400, 220, 0.14, vol * 0.48);
        this._playToneSweep(t, 'square', 220, 58, 0.12, vol * 0.38);
        break;

      case SFX_IDS.WHIP_HIT_ARMOUR:
      case SFX_IDS.DEFLECT:
      case SFX_IDS.GRAPPLE_LATCH:
        this._playToneSweep(t, 'square', 1320, 680, 0.12, vol * 0.35);
        this._playToneSweep(t, 'sawtooth', 1980, 920, 0.15, vol * 0.28);
        break;

      case SFX_IDS.HUNTER_JUMP:
        this._playToneSweep(t, 'square', 180, 420, 0.1, vol * 0.22);
        break;

      case SFX_IDS.HUNTER_LAND:
      case SFX_IDS.ARMOUR_STEP:
        this._playToneSweep(t, 'triangle', 110, 42, 0.09, vol * 0.32);
        break;

      case SFX_IDS.HUNTER_HURT:
        this._playToneSweep(t, 'sawtooth', 360, 110, 0.22, vol * 0.38);
        break;

      case SFX_IDS.CANDLE_BREAK:
        this._playNoiseSweep(t, 3200, 800, 0.09, vol * 0.28);
        this._playToneSweep(t, 'sine', 880, 1320, 0.08, vol * 0.22);
        break;

      case SFX_IDS.PICKUP_HEART:
      case SFX_IDS.PICKUP_LARGE_HEART:
        this._playArp(t, [74, 78, 81], 0.045, vol * 0.26);
        break;

      case SFX_IDS.PICKUP_SUBWEAPON:
      case SFX_IDS.PICKUP_MEAT:
      case SFX_IDS.PICKUP_ORB:
        this._playArp(t, [62, 66, 69, 74, 78], 0.055, vol * 0.32);
        break;

      case SFX_IDS.HOLY_RELIC:
      case SFX_IDS.BOSS_TRANSFORM:
        this._playArp(t, [62, 69, 74, 78, 81, 86], 0.07, vol * 0.42);
        this._playNoiseSweep(t, 2800, 400, 0.45, vol * 0.35);
        break;

      case SFX_IDS.GLASS_SHATTER:
        this._playNoiseSweep(t, 5200, 900, 0.38, vol * 0.52);
        this._playArp(t, [84, 79, 75, 72, 67], 0.04, vol * 0.35);
        break;

      case SFX_IDS.THUNDER:
      case SFX_IDS.WALL_BREAK:
      case SFX_IDS.BRIDGE_CRUMBLE:
      case SFX_IDS.ARMOUR_EXPLODE:
      case SFX_IDS.BOSS_DEATH:
        this._playNoiseSweep(t, 900, 95, 0.52, vol * 0.55);
        this._playToneSweep(t, 'sawtooth', 120, 32, 0.45, vol * 0.42);
        break;

      default:
        this._playToneSweep(t, 'triangle', 440, 220, 0.09, vol * 0.22);
        break;
    }
  }

  _playToneSweep(t, type, startFreq, endFreq, dur, gainVal) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + dur);
    gain.gain.setValueAtTime(gainVal, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain);
    gain.connect(this.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  _playNoiseSweep(t, startFreq, endFreq, dur, gainVal) {
    if (!this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(startFreq, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(60, endFreq), t + dur);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(gainVal, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.destination);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  _playArp(t, midiNotes, stepDur, gainVal) {
    for (let i = 0; i < midiNotes.length; i++) {
      const start = t + i * stepDur;
      const freq = midiToFreq(midiNotes[i]);
      this._playToneSweep(start, 'triangle', freq, freq * 1.002, stepDur * 1.6, gainVal);
    }
  }
}