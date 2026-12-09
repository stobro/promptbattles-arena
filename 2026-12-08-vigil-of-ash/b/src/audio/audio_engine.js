/**
 * Master 16-bit Gothic Web Audio Engine & Lookahead Pattern Sequencer.
 */

import { clamp } from '../utils/math.js';
import { SynthVoices, INSTRUMENT_IDS } from './synth_instruments.js';
import { MUSIC_TRACKS, TRACK_IDS } from './music_scores.js';
import { SoundEffects, SFX_IDS } from './sound_effects.js';

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.musicBus = null;
    this.sfxBus = null;
    this.reverbConvolver = null;
    this.reverbSend = null;

    this.voices = null;
    this.sfx = null;

    this.masterVolume = 0.78;
    this.musicVolume = 0.72;
    this.sfxVolume = 0.88;
    this.muted = false;
    this.unlocked = false;

    this.currentTrackId = null;
    this.currentScore = null;
    this.isPlayingMusic = false;
    this.currentStep = 0;
    this.nextStepTime = 0;
    this.lookaheadSeconds = 0.11;

    this._compiledChannels = [];
    this._pendingOrganIntro = false;

    this._initAudioGraph();
    this._bindAutoUnlockListeners();
  }

  _initAudioGraph() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.musicBus = this.ctx.createGain();
      this.sfxBus = this.ctx.createGain();
      this.reverbSend = this.ctx.createGain();

      this.masterGain.gain.value = this.masterVolume;
      this.musicBus.gain.value = this.musicVolume;
      this.sfxBus.gain.value = this.sfxVolume;
      this.reverbSend.gain.value = 0.32;

      this.reverbConvolver = this._createCathedralImpulseResponse();
      if (this.reverbConvolver) {
        this.reverbSend.connect(this.reverbConvolver);
        this.reverbConvolver.connect(this.masterGain);
      }

      this.musicBus.connect(this.masterGain);
      this.sfxBus.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.voices = new SynthVoices(this.ctx, this.musicBus, this.reverbSend);
      this.sfx = new SoundEffects(this.ctx, this.sfxBus);
    } catch (_) {
      this.ctx = null;
    }
  }

  _createCathedralImpulseResponse() {
    if (!this.ctx) return null;
    try {
      const rate = this.ctx.sampleRate;
      const len = Math.floor(rate * 1.4);
      const impulse = this.ctx.createBuffer(2, len, rate);
      for (let ch = 0; ch < 2; ch++) {
        const data = impulse.getChannelData(ch);
        for (let i = 0; i < len; i++) {
          const decay = Math.pow(1 - i / len, 2.4);
          data[i] = (Math.random() * 2 - 1) * decay * 0.35;
        }
      }
      const convolver = this.ctx.createConvolver();
      convolver.buffer = impulse;
      return convolver;
    } catch (_) {
      return null;
    }
  }

  _bindAutoUnlockListeners() {
    if (typeof window === 'undefined') return;
    const unlock = () => {
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      this.unlocked = true;
      if (this._pendingOrganIntro) {
        this._pendingOrganIntro = false;
        this.triggerOrganChordIntro();
      }
    };
    window.addEventListener('keydown', unlock, { passive: true });
    window.addEventListener('pointerdown', unlock, { passive: true });
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(
        this.muted ? 0 : this.masterVolume,
        this.ctx.currentTime
      );
    }
    return this.muted;
  }

  triggerOrganChordIntro() {
    if (!this.ctx || !this.voices) return;
    if (this.ctx.state === 'suspended') {
      this._pendingOrganIntro = true;
      this.ctx.resume().catch(() => {});
    }
    const now = this.ctx.currentTime + 0.02;
    const chord = ['D2', 'D3', 'A3', 'D4', 'F4', 'A4', 'D5'];
    for (let i = 0; i < chord.length; i++) {
      this.voices.playNote(INSTRUMENT_IDS.ORGAN, chord[i], now, 2.2, 0.72);
    }
    this.voices.playNote(INSTRUMENT_IDS.BELL, 'D5', now, 2.4, 0.8);
  }

  playMusic(trackId) {
    if (!trackId) return;
    const canonical = TRACK_IDS[trackId] || trackId;
    if (this.currentTrackId === canonical && this.isPlayingMusic) return;

    const score = MUSIC_TRACKS[canonical] || MUSIC_TRACKS.ACCURSED_HAMLET;
    this.currentTrackId = canonical;
    this.currentScore = score;
    this.isPlayingMusic = true;
    this.currentStep = 0;
    this.nextStepTime = this.ctx ? this.ctx.currentTime + 0.02 : 0;

    this._compiledChannels = (score.channels || []).map((ch) => {
      const map = new Map();
      for (const ev of ch.events || []) {
        if (!map.has(ev.step)) map.set(ev.step, []);
        map.get(ev.step).push(ev);
      }
      return {
        instrument: ch.instrument,
        isDrum: Boolean(ch.isDrum),
        stepMap: map
      };
    });
  }

  playSfx(sfxId, worldX = null) {
    if (this.muted || !this.sfx || !this.ctx) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.sfx.play(SFX_IDS[sfxId] || sfxId, 0, 1.0);
  }

  update(dt = 1 / 60) {
    if (!this.ctx || !this.isPlayingMusic || !this.currentScore || this.muted) return;
    if (this.ctx.state === 'suspended') return;

    const stepDuration = 60 / (this.currentScore.bpm || 130) / 4;
    const horizon = this.ctx.currentTime + this.lookaheadSeconds;

    if (this.nextStepTime < this.ctx.currentTime - 0.25) {
      this.nextStepTime = this.ctx.currentTime;
    }

    while (this.nextStepTime < horizon) {
      this._scheduleStep(this.currentStep, this.nextStepTime, stepDuration);
      this.nextStepTime += stepDuration;
      this.currentStep++;
      if (this.currentStep >= this.currentScore.totalSteps) {
        if (this.currentScore.loop !== false) {
          this.currentStep = 0;
        } else {
          this.isPlayingMusic = false;
          break;
        }
      }
    }
  }

  _scheduleStep(step, time, stepDuration) {
    if (!this.voices) return;
    for (let c = 0; c < this._compiledChannels.length; c++) {
      const ch = this._compiledChannels[c];
      const events = ch.stepMap.get(step);
      if (!events) continue;
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        if (ch.isDrum) {
          this.voices.playDrum(ev.drum, time, ev.vel || 0.8);
        } else {
          this.voices.playNote(
            ch.instrument,
            ev.note,
            time,
            (ev.len || 1) * stepDuration,
            ev.vel || 0.72
          );
        }
      }
    }
  }
}