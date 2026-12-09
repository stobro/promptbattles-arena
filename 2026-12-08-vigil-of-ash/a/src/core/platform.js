import { createInput, destroyInput, sampleInput, consumeEdges, lastActivity, neutralCommand } from './input.js';
import { loadProgress, loadOptions, saveProgress, saveOptions, commitProgress } from './progress.js';
import { createConductor, unlockAudio, suspendAudio, updateAudio } from '../audio/conductor.js';

const edgeKeys = ['jumpPressed', 'jumpReleased', 'strikePressed', 'strikeReleased',
  'secondaryPressed', 'secondaryReleased', 'switchPressed'];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function clear(p, scope) {
  const c = p.pending;
  if (scope !== 'pause') {
    for (const k of edgeKeys) c[k] = false;
    c.strikeAim = null; c.sweep.length = 0;
  }
  if (scope !== 'gameplay') c.pausePressed = false;
}

function sample(p, ms) {
  const c = sampleInput(p.input, ms), mail = p.pending;
  for (const k of edgeKeys) mail[k] ||= c[k];
  mail.pausePressed ||= c.pausePressed;
  if (c.strikePressed) {
    mail.strikeAim = c.strikeAim ? { ...c.strikeAim } : null;
    mail.sweep.length = 0;
  }
  mail.sweep.push(...c.sweep);
  if (mail.sweep.length > 32) mail.sweep.splice(0, mail.sweep.length - 32);
  consumeEdges(p.input);
  const command = { ...c, strikeAim: mail.strikeAim, sweep: mail.sweep.slice(), pausePressed: mail.pausePressed };
  for (const k of edgeKeys) command[k] = mail[k];
  if (c.jumpPressed || c.strikePressed || c.pausePressed || c.secondaryPressed) p.wake();
  return { command, activityMs: lastActivity(p.input) };
}

function listen(p, target, type, fn, options) {
  target.addEventListener(type, fn, options);
  p.cleanup.push(() => target.removeEventListener(type, fn, options));
}

export function openPlatform(canvas, pageOrigin) {
  const doc = canvas.ownerDocument, win = doc.defaultView;
  const p = { canvas, pageOrigin, input: createInput(win), progress: loadProgress(),
    options: loadOptions(), conductor: null, pending: neutralCommand(), cleanup: [], closed: false,
    persist: true, audioError: null };
  try { p.conductor = createConductor(); } catch (error) { p.audioError = error; }

  p.sample = ms => sample(p, ms);
  p.wake = () => {
    if (!p.conductor || p.closed || doc.hidden || p.conductor.context?.state === 'running') return;
    // Do not guard this with an "unlock pending" flag. On some devices a
    // resume() issued outside an activation stays pending indefinitely.
    // The trusted key/pointer event must issue its OWN resume() in-stack.
    void unlockAudio(p.conductor).catch(error => { p.audioError = error; });
  };
  const gesture = e => { if (e.isTrusted) p.wake(); };
  for (const t of ['keydown', 'pointerdown', 'touchend'])
    listen(p, win, t, gesture, { capture: true, passive: true });

  const blur = () => { consumeEdges(p.input); clear(p, 'all'); };
  listen(p, win, 'blur', blur);
  listen(p, doc, 'visibilitychange', () => {
    if (doc.hidden) { blur(); if (p.conductor) suspendAudio(p.conductor); }
  });
  listen(p, win, 'gamepaddisconnected', () => clear(p, 'all'));
  return p;
}

export function acknowledgeInput(p, scope = 'all') {
  if (!['pause', 'gameplay', 'all'].includes(scope)) throw new RangeError(`Input scope ${scope}`);
  if (p.acknowledge) p.acknowledge(scope); else clear(p, scope);
}

export function applyManualMilestones(p, milestones) {
  let next = p.progress;
  for (const m of milestones ?? []) if (m && (!m.source || m.source === 'manual'))
    next = commitProgress(next, { ...m, source: 'manual' });
  if (next !== p.progress) {
    p.progress = next;
    if (p.persist !== false) saveProgress(next);
  }
  return next;
}

export function applyOptions(p, patch) {
  const next = { ...p.options };
  if (Number.isFinite(patch?.volume)) next.master = clamp(patch.volume, 0, 1);
  if (typeof patch?.reducedFlashes === 'boolean') next.reducedFlashes = patch.reducedFlashes;
  p.options = next;
  if (p.persist !== false) saveOptions(next);
  return next;
}

export function presentAudio(p, timing, cue, s, view, events) {
  if (!p.conductor || p.closed) return;
  let heat = 0;
  for (const a of s.registry.actors) {
    if (a === s.hunter || !a.alive) continue;
    heat = Math.max(heat, 1 - (Math.abs(a.x - s.hunter.x) + .7 * Math.abs(a.y - s.hunter.y)) / 148);
  }
  const score = s.cleared ? 'rain-answer' : s.boss ?
    (s.boss.phase === 'unleaded' || s.boss.phaseIndex === 2 ? 'furnace-inversion' : 'crown-in-lead') :
    cue.take?.cue ?? s.room.spec.score;
  const transport = { ...timing, driver: cue.driver, options: p.options, paused: cue.paused,
    take: cue.take, takeTick: cue.takeTick, heat: s.boss?.alive ? 1 : heat, cue: score,
    phase: cue.bossPhase, cleared: s.cleared,
    rain: ['rain', 'forest'].includes(s.room.climate.kind) ? s.room.climate.density : 0 };
  try { updateAudio(p.conductor, events, { left: view.left, right: view.right }, transport); }
  catch (error) {
    if (!p.audioError) console.warn('Mournglass audio:', error);
    p.audioError = error;
  }
}

export function closePlatform(p) {
  if (!p || p.closed) return;
  p.closed = true;
  for (const remove of p.cleanup.splice(0).reverse()) remove();
  destroyInput(p.input);
  p.conductor?.dispose();
  p.conductor = null; clear(p, 'all');
}