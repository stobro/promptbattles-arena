/**
 * Original 16-bit Gothic Horror Multi-Track Music Scores.
 */

import { INSTRUMENT_IDS, DRUM_TYPES } from './synth_instruments.js';

export const TRACK_IDS = {
  OVERTURE_ECLIPSE: 'OVERTURE_ECLIPSE',
  ACCURSED_HAMLET: 'ACCURSED_HAMLET',
  WALTZ_IRON_NAVE: 'WALTZ_IRON_NAVE',
  CRYPT_REQUIEM: 'CRYPT_REQUIEM',
  SANGUINE_SERAPH: 'SANGUINE_SERAPH',
  VICTORY_FANFARE: 'VICTORY_FANFARE',

  TITLE: 'OVERTURE_ECLIPSE',
  INTRO: 'OVERTURE_ECLIPSE',
  VILLAGE: 'ACCURSED_HAMLET',
  VILLAGE_OUTSKIRTS: 'ACCURSED_HAMLET',
  HAUNTED_FOREST: 'ACCURSED_HAMLET',
  CASTLE: 'WALTZ_IRON_NAVE',
  CASTLE_NAVE: 'WALTZ_IRON_NAVE',
  ROTATING_CHAMBER: 'WALTZ_IRON_NAVE',
  ROTATING_CHAMBER_CRYPT: 'WALTZ_IRON_NAVE',
  CRYPT: 'CRYPT_REQUIEM',
  FLOODED_CRYPT: 'CRYPT_REQUIEM',
  BOSS: 'SANGUINE_SERAPH',
  SERAPH_SANCTUM: 'SANGUINE_SERAPH',
  STAGE_CLEAR: 'VICTORY_FANFARE',
  VICTORY: 'VICTORY_FANFARE'
};

function note(step, pitch, len = 2, vel = 0.75) {
  return { step, note: pitch, len, vel };
}

function drum(step, type, vel = 0.8) {
  return { step, drum: type, vel };
}

function buildArpChannel(instrument, notesList, totalSteps = 64, stepSize = 1, vel = 0.6) {
  const events = [];
  for (let s = 0; s < totalSteps; s += stepSize) {
    const pitch = notesList[(s / stepSize) % notesList.length];
    if (pitch) {
      events.push(note(s, pitch, stepSize, vel));
    }
  }
  return { instrument, events };
}

function buildRockDrumChannel(totalSteps = 64) {
  const events = [];
  for (let s = 0; s < totalSteps; s += 2) {
    if (s % 8 === 0) events.push(drum(s, DRUM_TYPES.KICK, 0.88));
    if (s % 8 === 4) events.push(drum(s, DRUM_TYPES.SNARE, 0.82));
    events.push(drum(s, s % 4 === 2 ? DRUM_TYPES.HAT_OPEN : DRUM_TYPES.HAT_CLOSED, 0.55));
  }
  return { isDrum: true, events };
}

export const MUSIC_TRACKS = {
  OVERTURE_ECLIPSE: {
    id: 'OVERTURE_ECLIPSE',
    bpm: 112,
    totalSteps: 32,
    loop: true,
    channels: [
      {
        instrument: INSTRUMENT_IDS.ORGAN,
        events: [
          note(0, 'D5', 4, 0.9),
          note(4, 'C#5', 2, 0.8),
          note(6, 'D5', 6, 0.9),
          note(12, 'A4', 4, 0.8),
          note(16, 'Bb4', 4, 0.85),
          note(20, 'G4', 4, 0.8),
          note(24, 'A4', 8, 0.9)
        ]
      },
      buildArpChannel(
        INSTRUMENT_IDS.HARPSICHORD,
        ['D3', 'F3', 'A3', 'D4', 'Bb2', 'D3', 'G3', 'Bb3', 'A2', 'C#3', 'E3', 'A3'],
        32,
        2,
        0.58
      ),
      {
        instrument: INSTRUMENT_IDS.BELL,
        events: [note(0, 'D5', 8, 0.85), note(16, 'A4', 8, 0.8)]
      }
    ]
  },

  ACCURSED_HAMLET: {
    id: 'ACCURSED_HAMLET',
    bpm: 136,
    totalSteps: 32,
    loop: true,
    channels: [
      {
        instrument: INSTRUMENT_IDS.ORGAN,
        events: [
          note(0, 'D5', 3, 0.85),
          note(3, 'F5', 1, 0.8),
          note(4, 'E5', 2, 0.82),
          note(6, 'D5', 2, 0.82),
          note(8, 'C#5', 4, 0.85),
          note(12, 'A4', 4, 0.8),
          note(16, 'Bb4', 3, 0.85),
          note(19, 'D5', 1, 0.8),
          note(20, 'C5', 2, 0.8),
          note(22, 'Bb4', 2, 0.8),
          note(24, 'A4', 6, 0.88),
          note(30, 'C#5', 2, 0.85)
        ]
      },
      buildArpChannel(
        INSTRUMENT_IDS.HARPSICHORD,
        ['D4', 'A3', 'F4', 'D4', 'E4', 'A3', 'G4', 'E4'],
        32,
        1,
        0.52
      ),
      buildArpChannel(
        INSTRUMENT_IDS.BASS,
        ['D2', 'D2', 'F2', 'G2', 'A2', 'A2', 'Bb2', 'A2'],
        32,
        2,
        0.82
      ),
      buildRockDrumChannel(32)
    ]
  },

  WALTZ_IRON_NAVE: {
    id: 'WALTZ_IRON_NAVE',
    bpm: 132,
    totalSteps: 24,
    loop: true,
    channels: [
      {
        instrument: INSTRUMENT_IDS.STRINGS,
        events: [
          note(0, 'E5', 4, 0.84),
          note(4, 'G5', 2, 0.8),
          note(6, 'F#5', 4, 0.82),
          note(10, 'E5', 2, 0.78),
          note(12, 'D#5', 4, 0.84),
          note(16, 'B4', 2, 0.78),
          note(18, 'C5', 4, 0.82),
          note(22, 'D#5', 2, 0.8)
        ]
      },
      buildArpChannel(
        INSTRUMENT_IDS.HARPSICHORD,
        ['E3', 'B3', 'G4', 'B3', 'F#3', 'B3', 'D#4', 'B3'],
        24,
        1,
        0.54
      ),
      buildArpChannel(INSTRUMENT_IDS.BASS, ['E2', 'G2', 'B2', 'B1'], 24, 6, 0.8),
      buildRockDrumChannel(24)
    ]
  },

  CRYPT_REQUIEM: {
    id: 'CRYPT_REQUIEM',
    bpm: 118,
    totalSteps: 32,
    loop: true,
    channels: [
      {
        instrument: INSTRUMENT_IDS.CHOIR,
        events: [
          note(0, 'C5', 8, 0.75),
          note(8, 'B4', 8, 0.75),
          note(16, 'Bb4', 8, 0.75),
          note(24, 'A4', 8, 0.8)
        ]
      },
      buildArpChannel(
        INSTRUMENT_IDS.BELL,
        ['A4', 'E4', 'C5', 'E4', 'G#4', 'E4', 'B4', 'E4'],
        32,
        2,
        0.62
      ),
      buildArpChannel(INSTRUMENT_IDS.BASS, ['A1', 'E2', 'F2', 'E2'], 32, 4, 0.78)
    ]
  },

  SANGUINE_SERAPH: {
    id: 'SANGUINE_SERAPH',
    bpm: 152,
    totalSteps: 32,
    loop: true,
    channels: [
      {
        instrument: INSTRUMENT_IDS.ORGAN,
        events: [
          note(0, 'D5', 2, 0.9),
          note(2, 'Eb5', 2, 0.88),
          note(4, 'F#5', 2, 0.92),
          note(6, 'G5', 2, 0.9),
          note(8, 'A5', 4, 0.95),
          note(12, 'G5', 2, 0.88),
          note(14, 'F#5', 2, 0.88),
          note(16, 'Eb5', 4, 0.9),
          note(20, 'D5', 4, 0.88),
          note(24, 'C#5', 4, 0.88),
          note(28, 'A4', 4, 0.85)
        ]
      },
      buildArpChannel(
        INSTRUMENT_IDS.HARPSICHORD,
        ['D4', 'Eb4', 'F#4', 'A4', 'G4', 'F#4', 'Eb4', 'C#4'],
        32,
        1,
        0.6
      ),
      buildArpChannel(
        INSTRUMENT_IDS.BASS,
        ['D2', 'D2', 'Eb2', 'D2', 'G2', 'F#2', 'Eb2', 'A1'],
        32,
        1,
        0.86
      ),
      buildRockDrumChannel(32)
    ]
  },

  VICTORY_FANFARE: {
    id: 'VICTORY_FANFARE',
    bpm: 128,
    totalSteps: 32,
    loop: false,
    channels: [
      {
        instrument: INSTRUMENT_IDS.ORGAN,
        events: [
          note(0, 'D5', 2, 0.9),
          note(2, 'D5', 2, 0.9),
          note(4, 'D5', 2, 0.9),
          note(6, 'A5', 6, 0.95),
          note(12, 'F#5', 4, 0.9),
          note(16, 'G5', 4, 0.9),
          note(20, 'A5', 4, 0.92),
          note(24, 'D6', 8, 1.0)
        ]
      },
      {
        instrument: INSTRUMENT_IDS.BELL,
        events: [note(6, 'A5', 6, 0.85), note(24, 'D6', 8, 0.9)]
      }
    ]
  }
};