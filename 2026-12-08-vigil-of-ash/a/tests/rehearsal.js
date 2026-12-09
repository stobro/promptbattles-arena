import { TICK_HZ } from '../src/core/clock.js';
import { neutralCommand } from '../src/core/input.js';
import { TAKES, findTake } from '../src/data/reel.js';
import { createSession, tickSession, snapshotSession, restoreSession } from '../src/systems/play.js';
import { createPilot, observePlay, drivePilot, restorePilot } from '../src/systems/pilot.js';
import { createDirector, updateDriver, activeSession, nextCommand, presentationCue } from '../src/systems/director.js';

const foot = h => ({ x: h.x, y: h.y, support: h.support, grounded: h.grounded });
const takeBy = id => {
  const t = TAKES.find(v => v.id === id);
  if (!t) throw new RangeError(`No take ${id}`);
  return t;
};

function cast(s, p, observation) {
  return drivePilot(p, observePlay(s, observation), s.tick);
}

function crew(resources, t) {
  return {
    s: createSession(resources, t.entry, t.seed),
    p: createPilot(t, t.seed), o: {}
  };
}

/* Compare actual structured snapshots, not JSON. In particular, a Set of
 * attack receipts is not {}, and Infinity is not a null lifetime. Report
 * the first differing path to make a failure useful at the workbench. */
function difference(a, b, path = '$', seen = new Map()) {
  if (Object.is(a, b)) return null;
  if (a == null || b == null || typeof a !== 'object' || typeof b !== 'object') {
    return { path, expected: a, actual: b };
  }
  if (seen.get(a)?.has(b)) return null;
  if (!seen.has(a)) seen.set(a, new Set());
  seen.get(a).add(b);
  const tag = x => Object.prototype.toString.call(x);
  if (tag(a) !== tag(b)) return { path, expected: tag(a), actual: tag(b) };
  if (a instanceof Map || a instanceof Set) {
    return difference([...a], [...b], path + '.entries', seen);
  }
  const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) {
    return { path, expected: ka, actual: kb };
  }
  for (const k of ka) {
    const result = difference(a[k], b[k], path + '.' + k, seen);
    if (result) return result;
  }
  return null;
}

export function verifyAnchorReplay(resources, takeId, anchorTick, endTick) {
  const t = takeBy(takeId);
  if (!Number.isInteger(anchorTick) || !Number.isInteger(endTick) ||
      anchorTick < 0 || endTick <= anchorTick || endTick > t.ticks)
    throw new RangeError('Replay interval must be inside one take');
  const A = crew(resources, t), B = crew(resources, t);
  while (A.s.tick < anchorTick) tickSession(A.s, cast(A.s, A.p, A.o));
  const anchor = { session: snapshotSession(A.s), memory: structuredClone(A.p.memory) };
  restoreSession(B.s, anchor.session);
  restorePilot(B.p, anchor);

  const report = { takeId, anchorTick, endTick, ok: true, mismatch: null };
  function compare(left, right, what) {
    const mismatch = difference(left, right, what);
    if (!mismatch) return true;
    report.ok = false;
    report.mismatch = { tick: A.s.tick, foot: foot(A.s.hunter), ...mismatch };
    return false;
  }
  if (!compare(snapshotSession(A.s), snapshotSession(B.s), 'restored')) return report;
  while (A.s.tick < endTick) {
    const ca = cast(A.s, A.p, A.o), cb = cast(B.s, B.p, B.o);
    if (!compare(ca, cb, 'command')) return report;
    const a = tickSession(A.s, ca), b = tickSession(B.s, cb);
    if (!compare(a, b, 'delivery')) return report;
  }
  if (compare(snapshotSession(A.s), snapshotSession(B.s), 'state'))
    compare(A.p.memory, B.p.memory, 'pilot');
  return report;
}

export function verifyDriverHandoff(resources) {
  const checks = [], progress = Object.freeze({ checkpoint: null, visited: Object.freeze([]) });
  const d = createDirector(resources, progress, 0);
  const idle = neutralCommand();
  const poll = (c, ms, activityMs = -Infinity) => updateDriver(d, { command: c, activityMs }, ms);
  const check = (name, value) => checks.push({ name, pass: !!value });
  poll(idle, 0);
  for (let i = 1; i <= 24; i++) {
    const state = poll(idle, i * 1000 / TICK_HZ);
    const s = activeSession(d);
    if (s.tick < state.targetTick) tickSession(s, nextCommand(d));
  }
  const shown = activeSession(d);
  const frame = snapshotSession(shown);
  const press = { ...idle, aimY: -1, strike: true, strikePressed: true,
    strikeAim: { x: 0, y: -1 } };
  const claim = poll(press, 401, 401);
  check('first down claims depicted registry', claim.manual && activeSession(d) === shown);
  check('takeover does not re-enter the room', !difference(frame, snapshotSession(activeSession(d))));
  check('first manual command retains strike-down aim', nextCommand(d).strikeAim?.y === -1);
  tickSession(shown, nextCommand(d));
  poll(idle, 405, 405);
  const paused = poll({ ...idle, pausePressed: true }, 420, 420);
  check('pause parks command and simulation clocks', paused.paused);
  poll(idle, 3500);
  check('a paused game remains under manual ownership', d.mode === 'manual' && d.paused);
  d.resume();
  poll(idle, 6499);
  check('no early idle cut', d.mode === 'manual');
  const parked = snapshotSession(shown);
  const returned = poll(idle, 6500);
  check('idle expiry follows absolute reel phase', returned.director &&
    d.take === findTake(6.5) && returned.session !== shown);
  for (let i = 1; i <= 12; i++) {
    const q = poll(idle, 6500 + i * 1000 / TICK_HZ);
    if (q.due > 0) tickSession(activeSession(d), nextCommand(d));
  }
  check('reel advances no manual clocks or ledgers', !difference(parked, snapshotSession(shown)));
  check('no save facts acquired by the director', d.progress === progress &&
    !progress.visited.length && progress.checkpoint === null);
  poll({ ...idle, moveX: -1, aimX: -1 }, 6710, 6710);
  check('next takeover returns parked manual owner', activeSession(d) === shown &&
    !difference(parked, snapshotSession(shown)));
  check('no director caption remains on the manual game', !presentationCue(d).caption);
  return { ok: checks.every(c => c.pass), checks };
}

const edits = [
  [0, 6, ['walk']],
  [6, 18, ['tollkeeperStrike', 'skeletonDeath', 'compass', 'candleBreak', 'drop', 'axeGargoyle']],
  [18, 30, ['grappleAttach', 'grappleRelease', 'lamp', 'bridgeFall', 'stair', 'armour']],
  [30, 42, ['turningDais', 'linkedGuard', 'guardContact', 'wallBreak', 'passage', 'spiderDescent']],
  [42, 60, ['entrance', 'glassfall', 'leadedAttack', 'fracture', 'unleadedAttack',
    'relicPulse', 'bossLethal', 'slowdown', 'bossDeathEnd', 'stageClear']]
];

function segmentFor(frame) {
  return edits.findIndex(([lo, hi]) => frame >= lo * 60 && frame < hi * 60);
}

function eventFact(e) {
  const out = { type: e.type };
  for (const k of ['id', 'actorId', 'ownerId', 'targetId', 'targetKind', 'attackId',
    'anchorId', 'machineId', 'sourceId', 'weapon', 'phase', 'pose', 'x', 'y', 'aimX', 'aimY']) {
    if (e[k] !== undefined) out[k] = e[k];
  }
  return out;
}

export function runRehearsal(resources = {}) {
  const stages = edits.map(([start, end]) => ({
    start, end, facts: Object.create(null), aims: new Set(), last: null
  }));
  const takes = [], failures = [];
  for (const t of TAKES) {
    const { s, p, o } = crew(resources, t), start = foot(s.hunter);
    let previousSupport = start.support, previousBossState = null;
    const track = { id: t.id, start, events: [], supportChanges: [],
      bossStates: [], respawns: 0, finish: null };
    takes.push(track);
    try {
      while (s.tick < t.ticks) {
        const commandTick = s.tick, absolute = t.startTick + commandTick;
        const segment = stages[segmentFor(absolute)];
        if (!segment) throw new Error(`Frame outside the one-minute edit: ${absolute}`);
        const c = cast(s, p, o), batch = tickSession(s, c);
        const h = s.hunter, b = s.boss, machine = s.machines.byId.get(h.support);
        const where = { takeId: t.id, tick: s.tick, frame: absolute, room: s.room.id, foot: foot(h) };
        segment.last = where;
        const mark = name => { segment.facts[name] ??= where; };
        if (!Number.isFinite(h.x + h.y + h.vx + h.vy)) throw new Error('Nonfinite hunter');
        if (Math.abs(h.x - start.x) > 12 && h.grounded && !h.dying) mark('walk');
        if (h.support !== previousSupport) {
          track.supportChanges.push({ ...where, from: previousSupport, to: h.support });
          previousSupport = h.support;
        }
        if (machine?.kind === 'stair' && (Math.abs(h.supportVx) + Math.abs(h.supportVy) > .001))
          mark('stair');
        if (machine?.kind === 'chandelier' ||
            s.machines.byId.get(h.arsenal.grapple?.machineId)?.kind === 'chandelier') mark('lamp');
        if (h.arsenal.phase === 'guard' && Math.abs(h.arsenal.guardSpeed) > .003 &&
            s.registry.actors.some(a => a.kind === 'knight' && a.alive)) mark('linkedGuard');
        if (s.machines.list.some(m => m.kind === 'rotor' &&
            Math.abs(m.local.turn - m.prevLocal.turn) > .00001) && h.grounded) mark('turningDais');
        for (const a of s.registry.actors) {
          if (a.kind === 'armour' && a.alive && Math.abs(a.x - h.x) < 110) mark('armour');
          if (a.kind === 'spider' && a.y - a.prevY > .25 && !a.grounded) mark('spiderDescent');
        }
        if (b) {
          const state = `${b.phase}/${b.state}/${b.move?.id ?? b.move ?? ''}`;
          if (state !== previousBossState) {
            track.bossStates.push({ ...where, state });
            previousBossState = state;
          }
          if (b.state === 'entrance') mark('entrance');
          if (b.state === 'fracture' || b.phaseIndex === 2) mark('fracture');
          if (b.state === 'attack') mark(b.phaseIndex === 2 ? 'unleadedAttack' : 'leadedAttack');
        }
        const panes = s.room.state.glass.get('investiture-glass');
        if (panes === true || panes?.size > 0) mark('glassfall');
        if (s.slowTicks > 0 && s.timeScale < 1 && batch.frozen) mark('slowdown');
        for (const e of batch.events) {
          track.events.push({ tick: s.tick, frame: absolute, ...eventFact(e) });
          mark(e.type);
          if (e.type === 'respawn') track.respawns++;
          if (e.type === 'chainCast') {
            segment.aims.add(`${e.aimX},${e.aimY}`);
            if (segment.aims.size === 8) mark('compass');
          }
          if (e.type === 'hit' && e.targetKind === 'tollkeeper' && e.weapon === 'chain')
            mark('tollkeeperStrike');
          if (e.type === 'death' && e.targetKind === 'tollkeeper') mark('skeletonDeath');
          if (e.type === 'hit' && e.weapon === 'axe' && e.targetKind === 'gargoyle')
            mark('axeGargoyle');
          if (e.type === 'deflect' || e.type === 'hit' && e.weapon === 'guard') mark('guardContact');
        }
      }
    } catch (error) {
      failures.push({ takeId: t.id, tick: s.tick, frame: t.startTick + s.tick,
        foot: foot(s.hunter), error: String(error) });
    }
    track.finish = foot(s.hunter);
  }
  edits.forEach(([, end, expected], i) => {
    const g = stages[i];
    for (const beat of expected) if (!g.facts[beat]) {
      failures.push({ ...(g.last ?? { takeId: findTake(end - .01).id, tick: 0, foot: null }),
        frame: end * 60 - 1, missing: beat });
    }
    g.aims = [...g.aims];
  });
  failures.sort((a, b) => a.frame - b.frame);
  const replay = TAKES.map(t => {
    const anchor = Math.floor(t.ticks * .46);
    return verifyAnchorReplay(resources, t.id, anchor, Math.min(t.ticks, anchor + 37));
  });
  const handoff = verifyDriverHandoff(resources);
  return { ok: !failures.length && handoff.ok && replay.every(r => r.ok),
    firstMiss: failures[0] ?? null, failures, stages, takes, replay, handoff };
}