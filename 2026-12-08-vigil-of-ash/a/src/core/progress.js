import { REGALIA, WEAPONS } from '../data/codex.js';
import { ROAD_ROOMS } from '../data/road.js';
import { KEEP_ROOMS } from '../data/keep.js';
import { DEEP_ROOMS } from '../data/underkeep.js';
import { CHECKPOINTS } from '../data/encounters.js';

/*
 * Save only facts which survive a death. In particular, no room instance,
 * encounter clock, projectile, reel seed, camera or temporary pose belongs
 * here. Checkpoint coordinates and restoration rules come from CHECKPOINTS.
 *
 * commitProgress is a reducer. Stamp a milestone with source:'manual' at
 * the driver boundary, AFTER a manual tick. Never stamp replayed consequences
 * during a seek. An ignored/repeated milestone returns its input by identity,
 * so the caller can avoid touching storage. Persist with saveProgress(next).
 *
 * Milestones:
 *   { source:'manual', kind:'visit',      id: roomId }
 *   { source:'manual', kind:'checkpoint', id: checkpointId, charge?, secondary? }
 *   { source:'manual', kind:'passage',    id: onBreak.flag }
 *   { source:'manual', kind:'discovery',  id: discoveryTrigger.target }
 *   { source:'manual', kind:'regalia',    id: uniqueItemId }
 *   { source:'manual', kind:'equip',      id: secondaryId }
 *   { source:'manual', kind:'clear',      id:'seal' }  // bossDeathEnd
 */

const VERSION = 1;
const SAVE_KEY = 'mournglass.progress';
const OPTIONS_KEY = 'mournglass.options';
const MAX_CHARS = 16384;

const roomIds = new Set();
const passages = new Map();
const discoveries = new Map();
for (const room of [...ROAD_ROOMS, ...KEEP_ROOMS, ...DEEP_ROOMS]) {
  roomIds.add(room.id);
  for (const b of room.breakables) {
    if (b.onBreak?.kind === 'passage') passages.set(b.onBreak.flag, room.id);
  }
  for (const t of room.triggers) {
    if (t.kind === 'discovery') discoveries.set(t.target, room.id);
  }
}
const items = new Set(Object.keys(REGALIA).filter(k => REGALIA[k].unique));
const secondaries = new Set(WEAPONS.order);
const vigils = new Set(Object.keys(CHECKPOINTS));
const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);

function read(key) {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    if (!raw || raw.length > MAX_CHARS) return null;
    const v = JSON.parse(raw);
    return record(v) && v.version === VERSION ? v : null;
  } catch {
    return null;
  }
}

function write(key, data) {
  try {
    const store = globalThis.localStorage;
    if (!store) return false;
    store.setItem(key, JSON.stringify(data));
    return true;
  } catch {
    // Includes private-mode storage refusal and exhausted per-origin quota.
    return false;
  }
}

function bounded(v, lo, hi, fallback) {
  return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback;
}

function list(v, valid) {
  if (!Array.isArray(v)) return [];
  const seen = new Set();
  for (const id of v) if (valid.has(id)) seen.add(id);
  return [...seen];
}

function add(xs, id) {
  return xs.includes(id) ? xs : [...xs, id];
}

function charge(v, fallback) {
  return Math.floor(bounded(v, 0, REGALIA.charge.maximum, fallback));
}

export function freshProgress() {
  return {
    version: VERSION,
    checkpoint: 'road-start',
    charge: REGALIA.charge.starting,
    secondary: WEAPONS.order[0],
    visitedRooms: ['floodtoll'],
    openedPassages: [],
    discoveries: [],
    regalia: [],
    cleared: false
  };
}

function normalize(v) {
  const p = freshProgress();
  if (!record(v) || v.version !== VERSION) return p;
  if (vigils.has(v.checkpoint)) p.checkpoint = v.checkpoint;
  p.charge = charge(v.charge, p.charge);
  if (secondaries.has(v.secondary)) p.secondary = v.secondary;
  p.visitedRooms = add(add(list(v.visitedRooms, roomIds), 'floodtoll'), CHECKPOINTS[p.checkpoint].room);
  p.openedPassages = list(v.openedPassages, passages);
  p.discoveries = list(v.discoveries, discoveries);
  p.regalia = list(v.regalia, items);
  for (const id of p.openedPassages) p.visitedRooms = add(p.visitedRooms, passages.get(id));
  for (const id of p.discoveries) p.visitedRooms = add(p.visitedRooms, discoveries.get(id));
  // There is no separate writable victory bit which can disagree with
  // possession of the Cold Investiture.
  p.cleared = p.regalia.includes('seal');
  if (p.cleared) p.visitedRooms = add(p.visitedRooms, 'glass-throne');
  return p;
}

export function loadProgress() {
  return normalize(read(SAVE_KEY));
}

export function commitProgress(progress, milestone) {
  const p = progress ?? freshProgress();
  if (milestone?.source !== 'manual') return p;

  const { kind, id } = milestone;
  let patch;
  switch (kind) {
    case 'checkpoint':
      if (!vigils.has(id)) return p;
      patch = {
        checkpoint: id,
        visitedRooms: add(p.visitedRooms, CHECKPOINTS[id].room),
        charge: charge(milestone.charge, p.charge),
        secondary: secondaries.has(milestone.secondary) ? milestone.secondary : p.secondary
      };
      break;
    case 'visit':
      if (!roomIds.has(id)) return p;
      patch = { visitedRooms: add(p.visitedRooms, id) };
      break;
    case 'passage':
      if (!passages.has(id)) return p;
      patch = {
        openedPassages: add(p.openedPassages, id),
        visitedRooms: add(p.visitedRooms, passages.get(id))
      };
      break;
    case 'discovery':
      if (!discoveries.has(id)) return p;
      patch = {
        discoveries: add(p.discoveries, id),
        visitedRooms: add(p.visitedRooms, discoveries.get(id))
      };
      break;
    case 'equip':
      if (!secondaries.has(id)) return p;
      patch = { secondary: id };
      break;
    case 'regalia':
    case 'clear':
      if (!items.has(id) || (kind === 'clear' && id !== 'seal')) return p;
      patch = { regalia: add(p.regalia, id) };
      if (id === 'seal') {
        patch.cleared = true;
        patch.visitedRooms = add(p.visitedRooms, 'glass-throne');
      }
      break;
    default:
      return p;
  }
  return Object.keys(patch).some(k => p[k] !== patch[k]) ? { ...p, ...patch } : p;
}

export function saveProgress(progress) {
  if (!record(progress) || progress.version !== VERSION || !vigils.has(progress.checkpoint)) {
    return false;
  }
  return write(SAVE_KEY, normalize(progress));
}

// Options are independent: turning the music down at the title cannot
// create a checkpoint, and starting a fresh journey need not reset gain.
function cleanOptions(v) {
  return {
    version: VERSION,
    muted: v?.muted === true,
    master: bounded(v?.master, 0, 1, 0.78),
    music: bounded(v?.music, 0, 1, 0.81),
    effects: bounded(v?.effects, 0, 1, 0.91),
    reducedFlashes: v?.reducedFlashes === true,
    shake: bounded(v?.shake, 0, 1, 0.85),
    captions: v?.captions !== false
  };
}

export function loadOptions() {
  return cleanOptions(read(OPTIONS_KEY));
}

export function saveOptions(options) {
  write(OPTIONS_KEY, cleanOptions(options));
}