/**
 * Web Audio API 16-bit Gothic Synthesis Voices & PCM-Style Drum Kit.
 */

import { clamp } from '../utils/math.js';

export const INSTRUMENT_IDS = {
  ORGAN: 'ORGAN',
  HARPSICHORD: 'HARPSICHORD',
  STRINGS: 'STRINGS',
  BRASS: 'BRASS',
  CHOIR: 'CHOIR',
  BASS: 'BASS',
  BELL: 'BELL',
  LEAD_SYNTH: 'LEAD_SYNTH'
};

export const DRUM_TYPES = {
  KICK: 'KICK',
  SNARE: 'SNARE',
  HAT_CLOSED: 'HAT_CLOSED',
  HAT_OPEN: 'HAT_OPEN',
  CRASH: 'CRASH',
  TOM_HIGH: 'TOM_HIGH',
  TOM_LOW: 'TOM_LOW',
  TIMPANI: 'TIMPANI'
};

const NOTE_OFFSETS = {
  C: 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  F: 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11
};

export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function noteToMidi(noteOrMidi) {
  if (typeof noteOrMidi === 'number') return noteOrMidi;
  if (!noteOrMidi || typeof noteOrMidi !== 'string') return 60;
  const m = /^([A-G][#b]?)(-?\d+)$/.exec(noteOrMidi.trim());
  if (!m) return 60;
  const semi = NOTE_OFFSETS[m[1]] || 0;
  const oct = parseInt(m[2], 10);
  return (oct + 1) * 12 + semi;
}

export class SynthVoices {
  constructor(ctx, destination, reverbDestination = null) {
    this.ctx = ctx;
    this.destination = destination;
    this.reverbDestination = reverbDestination;
    this.organWave = this._createCathedralOrganWave();
    this.noiseBuffer = this._createNoiseBuffer(0.6);
  }

  _createCathedralOrganWave() {
    if (!this.ctx) return null;
    // Pipe organ drawbar harmonics (16', 8', 4', 2-2/3', 2', 1-3/5', 1-1/3', 1')
    const real = new Float32Array(12);
    const imag = new Float32Array(12);
    imag[1] = 1.0;
    imag[2] = 0.85;
    imag[3] = 0.45;
    imag[4] = 0.72;
    imag[5] = 0.25;
    imag[6] = 0.4;
    imag[8] = 0.5;
    imag[10] = 0.22;
    try {
      return this.ctx.createPeriodicWave(real, imag);
    } catch (_) {
      return null;
    }
  }

  _createNoiseBuffer(duration = 0.5) {
    if (!this.ctx) return null;
    const len = Math.floor(this.ctx.sampleRate * duration);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    // 16-bit stepped LFSR-style noise
    for (let i = 0; i < len; i++) {
      data[i] = Math.round((Math.random() * 2 - 1) * 16) / 16;
    }
    return buf;
  }

  playNote(instrumentId, noteOrMidi, time, duration = 0.25, velocity = 0.7, pan = 0) {
    if (!this.ctx) return;
    const t = Math.max(this.ctx.currentTime, time || this.ctx.currentTime);
    const midi = noteToMidi(noteOrMidi);
    const freq = midiToFreq(midi);
    const vel = clamp(velocity, 0.05, 1.0);
    const dur = Math.max(0.05, duration);

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    let sendReverb = 0.25;

    switch (instrumentId) {
      case INSTRUMENT_IDS.ORGAN:
        if (this.organWave) {
          osc1.setPeriodicWave(this.organWave);
          osc2.setPeriodicWave(this.organWave);
        } else {
          osc1.type = 'sawtooth';
          osc2.type = 'triangle';
        }
        osc1.frequency.setValueAtTime(freq, t);
        osc2.frequency.setValueAtTime(freq * 1.003, t);
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(3400, t);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(vel * 0.26, t + 0.018);
        gain.gain.setValueAtTime(vel * 0.22, t + dur * 0.85);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.08);
        sendReverb = 0.45;
        break;

      case INSTRUMENT_IDS.HARPSICHORD:
        osc1.type = 'sawtooth';
        osc2.type = 'square';
        osc1.frequency.setValueAtTime(freq, t);
        osc2.frequency.setValueAtTime(freq * 2.0, t);
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1800, t);
        filter.Q.setValueAtTime(1.2, t);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(vel * 0.24, t + 0.006);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + Math.min(dur + 0.12, 0.45));
        sendReverb = 0.3;
        break;

      case INSTRUMENT_IDS.BASS:
        osc1.type = 'sawtooth';
        osc2.type = 'square';
        osc1.frequency.setValueAtTime(freq, t);
        osc2.frequency.setValueAtTime(freq * 0.5, t);
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(1400, t);
        filter.frequency.exponentialRampToValueAtTime(280, t + dur);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(vel * 0.32, t + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.04);
        sendReverb = 0.05;
        break;

      case INSTRUMENT_IDS.BELL:
        osc1.type = 'sine';
        osc2.type = 'triangle';
        osc1.frequency.setValueAtTime(freq, t);
        osc2.frequency.setValueAtTime(freq * 2.756, t);
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(4800, t);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(vel * 0.25, t + 0.005);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(dur, 0.75));
        sendReverb = 0.55;
        break;

      case INSTRUMENT_IDS.STRINGS:
      case INSTRUMENT_IDS.CHOIR:
      default:
        osc1.type = 'sawtooth';
        osc2.type = 'sawtooth';
        osc1.frequency.setValueAtTime(freq * 0.997, t);
        osc2.frequency.setValueAtTime(freq * 1.003, t);
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(instrumentId === INSTRUMENT_IDS.CHOIR ? 1500 : 2400, t);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(vel * 0.2, t + 0.045);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.14);
        sendReverb = 0.45;
        break;
    }

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(this.destination);

    if (this.reverbDestination && sendReverb > 0) {
      const send = this.ctx.createGain();
      send.gain.value = sendReverb;
      gain.connect(send);
      send.connect(this.reverbDestination);
    }

    const stopTime = t + dur + 0.2;
    osc1.start(t);
    osc2.start(t);
    osc1.stop(stopTime);
    osc2.stop(stopTime);
  }

  playDrum(drumType, time, velocity = 0.8) {
    if (!this.ctx) return;
    const t = Math.max(this.ctx.currentTime, time || this.ctx.currentTime);
    const vel = clamp(velocity, 0.05, 1.0);

    if (drumType === DRUM_TYPES.KICK || drumType === DRUM_TYPES.TIMPANI) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      const startF = drumType === DRUM_TYPES.TIMPANI ? 145 : 130;
      const endF = drumType === DRUM_TYPES.TIMPANI ? 62 : 38;
      osc.frequency.setValueAtTime(startF, t);
      osc.frequency.exponentialRampToValueAtTime(endF, t + 0.14);
      gain.gain.setValueAtTime(vel * 0.42, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      osc.connect(gain);
      gain.connect(this.destination);
      osc.start(t);
      osc.stop(t + 0.24);
      return;
    }

    if (!this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    if (drumType === DRUM_TYPES.SNARE) {
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1100, t);
      gain.gain.setValueAtTime(vel * 0.28, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    } else {
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(5200, t);
      const dur = drumType === DRUM_TYPES.CRASH || drumType === DRUM_TYPES.HAT_OPEN ? 0.28 : 0.06;
      gain.gain.setValueAtTime(vel * 0.16, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    }

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.destination);
    src.start(t);
    src.stop(t + 0.32);
  }
}