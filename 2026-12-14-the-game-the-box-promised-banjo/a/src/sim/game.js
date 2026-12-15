import {
  clamp, saturate, lerp, smooth, smoother, damp, hash32
} from '../core/math.js';

import { makeCommand, copyCommand } from '../core/input.js';

import {
  GAME, FLIGHT, PLAYFIELD, HERO, SCORING, getDifficulty
} from '../data/game.js';

import {
  STAGES, getStage, sampleEnvironment
} from '../data/route.js';

import {
  LOOP_SECONDS, findCue, getTimeScale
} from '../data/cues.js';

import { createExchangeController } from '../data/exchange.js';

import {
  ENTITY_KIND, EVENT,
  createSimulationState, resetSimulationState,
  beginSimulationStep, interpolateEntity,
  removeEntity, resolveHandle
} from './entities.js';

import {
  createCollisionWorld, clampToFlightBounds
} from './collisions.js';

import {
  createEncounterController, spawnFormation,
  updateOpponents, updateBossAI, beginBossEncounter
} from './opponents.js';

import {
  updateFlight, updateWeapons, updateProjectiles,
  updateSpecial, updateClementine,
  resolveContacts, updateScoring
} from './combat.js';

const STARTS = [0, 12, 26, 40];
const ENDS = [0, 26, 40, 48];

const COMBAT = new Set(['stage', 'boss', 'bossApproach']);
const FINISHED = new Set(['victory', 'defeat', 'epilogue']);

function number(...values) {
  for (const value of values) {
    if (Number.isFinite(value)) return value;
  }
  return 0;
}

function wrapTime(t) {
  if (!Number.isFinite(t)) return 0;
  return ((t % LOOP_SECONDS) + LOOP_SECONDS) % LOOP_SECONDS;
}

function stageNumber(value) {
  if (value && typeof value === 'object') {
    value = value.id ?? value.stage;
  }

  if (typeof value === 'string') {
    const item = STAGES.find(stage =>
      stage.key === value || stage.name === value ||
      String(stage.id) === value
    );

    if (item) return item.id;
  }

  return clamp(Math.round(Number(value) || 1), 1, GAME.stageCount);
}

function durationOf(stage, mode) {
  const data = getStage(stage);

  return mode === 'director'
    ? ENDS[stage] - STARTS[stage]
    : Math.max(0.01, number(data.duration, data.playerDuration, 36));
}

function syncPrevious(object) {
  object.px = object.prevX = object.x;
  object.py = object.prevY = object.y;
  object.pz = object.prevZ = object.z ?? 0;

  object.prevAngle = object.angle ?? 0;
  object.prevBank = object.bank ?? 0;
  object.prevPitch = object.pitch ?? 0;
}

function changePhase(state, phase) {
  if (state.phase === phase) return false;

  const previous = state.phase;

  state.previousPhase = previous;
  state.phase = phase;
  state.phaseTime = 0;
  state.phaseProgress = 0;

  state.emit(EVENT.PHASE, {
    previous,
    next: phase,
    phase,
    mode: state.mode
  });

  return true;
}

function clearPool(state, kind) {
  const pool = state.pools[kind];

  if (!pool) return;

  for (let i = pool.active.length - 1; i >= 0; i--) {
    removeEntity(state, pool.active[i]);
  }
}

function clearEncounter(state, keepFriendly = false) {
  clearPool(state, ENTITY_KIND.TETHER);
  clearPool(state, ENTITY_KIND.ENEMY);
  clearPool(state, ENTITY_KIND.HOSTILE);
  clearPool(state, ENTITY_KIND.HAZARD);

  if (!keepFriendly) clearPool(state, ENTITY_KIND.FRIENDLY);

  state.contacts.length = 0;
  state.collisionWorld?.clear();
}

function resetDog(state, sleeping) {
  const h = state.hero;
  const dog = state.dog;

  dog.x = dog.homeX = h.x + 0.69;
  dog.y = dog.homeY = h.y - 0.43;
  dog.z = dog.homeZ = 0.14;

  dog.vx = dog.vy = 0;
  dog.fetching = false;
  dog.returning = false;
  dog.attached = true;
  dog.carrying = false;
  dog.fetchRequested = false;
  dog.fetchTime = 0;
  dog.fetchProgress = 0;
  dog.target = null;
  dog.targetId = null;
  dog.sleeping = sleeping;
  dog.angle = 0;
  dog.leap = 0;
  dog.facing = 1;
  dog.bark = 0;

  dog.state = dog.behavior = dog.mode = sleeping ? 'sleep' : 'ride';

  syncPrevious(dog);
}

function placeAtRest(state) {
  const h = state.hero;

  h.x = h.y = h.z = 0;
  h.vx = h.vy = h.ax = h.ay = 0;
  h.bank = h.pitch = 0;
  h.recoil = h.impact = h.hitFlash = 0;
  h.fireHeld = false;
  h.fireCooldown = h.fireTimer = 0;
  h.targetId = null;
  h.aimAngle = 0;
  h.aimX = 1;
  h.aimY = 0;
  h.hover = 0;

  h.state = h.behavior = 'resting';

  h.muzzleX = 0.59;
  h.muzzleY = 0.31;
  h.targetX = 4;
  h.targetY = 0.31;

  syncPrevious(h);
  resetDog(state, true);

  state.flight = 0;
  state.speed = 0;
  state.speedNormalized = 0;
  state.hookState = 'hidden';
  state.hookProgress = 0;
  state.launchProgress = 0;

  state.special.active = false;
  state.special.released = false;
  state.special.radius = 0;
  state.special.previousRadius = 0;
  state.special.strength = 0;
  state.special.timeScale = 1;
  state.timeScale = 1;
}

function startPosition() {
  return {
    x: number(
      HERO.startX, HERO.spawnX,
      HERO.start?.x, PLAYFIELD.startX, -3.38
    ),
    y: number(
      HERO.startY, HERO.spawnY,
      HERO.start?.y, PLAYFIELD.startY, -0.13
    )
  };
}

function flightStart(state) {
  const h = state.hero;
  const start = startPosition();

  h.x = start.x;
  h.y = start.y;
  h.z = 0;
  h.vx = h.vy = 0;
  h.ax = h.ay = 0;
  h.bank = h.pitch = 0;
  h.hover = 0;

  h.active = true;
  h.dead = false;
  h.state = h.behavior = 'flight';

  clampToFlightBounds(h, state.bounds);

  h.muzzleX = h.x + 0.59;
  h.muzzleY = h.y + 0.31;
  h.targetX = h.x + 5.71;
  h.targetY = h.muzzleY;

  syncPrevious(h);
  resetDog(state, false);
}

function startStage(state, stage, options = {}) {
  const id = stageNumber(stage);
  const previous = state.stage;

  if (!options.keepEntities) {
    clearEncounter(state, options.keepFriendly ?? false);
  }

  if (previous !== id || options.clearPickups) {
    clearPool(state, ENTITY_KIND.PICKUP);
  }

  state.stage = state.stageId = id;
  state.stageDuration = durationOf(id, state.mode);

  state.stageElapsed = Math.max(0, options.elapsed ?? 0);
  state.stageTime = state.stageElapsed;

  state.stageProgress = saturate(
    state.stageElapsed / state.stageDuration
  );

  state.stageStartTime = state.time - state.stageElapsed;
  state.stageSimulationTime = 0;
  state.waveIndex = 0;
  state.encounterComplete = false;
  state.pendingStage = 0;
  state.transitionTime = 0;

  state.flight = 1;
  state.speedNormalized = 1;
  state.speed = getStage(id).speed ?? FLIGHT.cruiseSpeed;

  state.hero.state = state.hero.behavior = 'flight';
  state.hero.active = true;
  state.hero.fireHeld = false;

  state.dog.sleeping = false;
  state.fetchTriggered = false;
  state.specialTriggered = false;

  if (options.placeHero) flightStart(state);

  if (state.phase === 'stage') {
    state.phaseTime = 0;
    state.phaseProgress = 0;
  } else {
    changePhase(state, 'stage');
  }

  state.encounters.reset(id, state.mode, hash32(
    state.seed ^ Math.imul(id, 0x1b873593)
  ));

  if (state.stageElapsed > 0.001 && options.seek) {
    state.encounters.seek(state.stageElapsed);
  }

  if (id === 3 && state.mode === 'director') {
    state.exchange.reset();
    state.wavesRemaining = state.exchange.getRemaining();
  } else {
    state.exchange.leave();
    state.wavesRemaining = state.encounters.getRemaining();
  }

  const data = getStage(id);

  state.emit(EVENT.STAGE, {
    stage: id,
    previousStage: previous,
    name: data.name,
    key: data.key,
    mode: state.mode,
    duration: state.stageDuration
  });

  state.emit(EVENT.STAGE_START, {
    stage: id,
    name: data.name,
    key: data.key,
    number: data.number ?? String(id).padStart(2, '0'),
    duration: state.stageDuration
  });
}

function beginCrossing(state, nextStage) {
  if (state.phase === 'crossing') return;

  state.pendingStage = nextStage;
  state.transitionTime = 0;

  state.stats.stagesCleared = Math.max(
    state.stats.stagesCleared, state.stage
  );

  state.emit(EVENT.STAGE_CLEAR, {
    stage: state.stage,
    score: state.score,
    combo: state.combo,
    nextStage
  });

  changePhase(state, 'crossing');

  state.emit(EVENT.CROSSING, {
    from: state.stage,
    to: nextStage,
    duration: GAME.crossingDuration
  });

  state.hero.invulnerable = Math.max(
    state.hero.invulnerable,
    GAME.crossingDuration + 0.31
  );

  clearEncounter(state, true);
}

function beginBoss(state) {
  if (state.bossStarted && state.boss.active) {
    changePhase(state, 'boss');
    return;
  }

  clearEncounter(state);
  state.exchange.leave();

  state.stage = state.stageId = 3;
  state.stageProgress = 1;
  state.stageElapsed = state.stageTime = state.stageDuration;

  state.flight = state.speedNormalized = 1.03;
  state.hero.invulnerable = Math.max(state.hero.invulnerable, 0.69);

  state.fetchTriggered = true;
  state.encounterComplete = true;
  state.wavesRemaining = 0;

  changePhase(state, 'boss');
  beginBossEncounter(state);
}

export function advanceStage(state) {
  if (state.phase !== 'stage') return false;

  if (state.stage < GAME.stageCount) {
    beginCrossing(state, state.stage + 1);
  } else {
    state.stats.stagesCleared = GAME.stageCount;

    state.emit(EVENT.STAGE_CLEAR, {
      stage: state.stage,
      score: state.score,
      combo: state.combo,
      nextStage: 'boss'
    });

    beginBoss(state);
  }

  return true;
}

function releaseHook(state) {
  if (state.hookReleased) return;

  state.hookReleased = true;
  state.hookState = 'released';
  state.hookProgress = 1;

  state.emit(EVENT.HOOK_RELEASE, {
    x: state.hero.x + 1.19,
    y: state.hero.y - 0.23,
    z: -0.43
  });
}

function hookMode(state, mode, progress) {
  const previous = state.hookState;

  state.hookState = mode;
  state.hookProgress = saturate(progress);

  if (mode === previous) return;

  state.emit(EVENT.HOOK, {
    previous,
    mode,
    action: mode,
    progress: state.hookProgress
  });

  if (mode === 'latched') {
    state.emit(EVENT.HOOK_ATTACH, {
      x: state.hero.x + 1.19,
      y: state.hero.y - 0.23,
      z: -0.43,
      strength: 0.79
    });
  }

  if (mode === 'taut') {
    state.emit(EVENT.DOG_WAKE, {
      x: state.dog.x,
      y: state.dog.y
    });
  }
}

export function updateLaunch(state, dt) {
  const director = state.mode === 'director';
  const duration = director ? 6 : GAME.playerLaunchDuration;

  const elapsed = director
    ? clamp(state.directorTime - 6, 0, 6)
    : state.phaseTime;

  const progress = saturate(elapsed / Math.max(0.001, duration));

  state.launchProgress = progress;
  state.phaseProgress = progress;

  const captureEnd = director ? 3.25 / 6 : 0.35;
  const lift = smoother(captureEnd, 1, progress);

  const h = state.hero;
  const dog = state.dog;
  const cue = state.cue ?? {};

  let mode;
  let hookProgress;

  if (director && cue.hook && cue.hook !== 'hidden') {
    mode = cue.hook;
    hookProgress = state.cueProgress;
  } else if (progress < 0.25) {
    mode = 'approach';
    hookProgress = progress / 0.25;
  } else if (progress < captureEnd) {
    mode = 'latched';
    hookProgress = (progress - 0.25) /
      Math.max(0.001, captureEnd - 0.25);
  } else if (progress < 0.76) {
    mode = 'taut';
    hookProgress = (progress - captureEnd) /
      Math.max(0.001, 0.76 - captureEnd);
  } else {
    mode = 'towing';
    hookProgress = (progress - 0.76) / 0.24;
  }

  if (!state.hookReleased) {
    if (mode === 'released') releaseHook(state);
    else hookMode(state, mode, hookProgress);
  }

  const start = startPosition();

  const tension = smooth(0.21, captureEnd + 0.07, progress);

  h.x = lerp(0, start.x, lift) +
    Math.sin(progress * Math.PI * 5) * tension * (1 - lift) * 0.063;

  h.y = lerp(0, start.y, lift) +
    Math.sin(lift * Math.PI) * 0.29;

  h.vx = (h.x - h.px) / Math.max(0.00001, dt);
  h.vy = (h.y - h.py) / Math.max(0.00001, dt);

  h.bank = -Math.sin(lift * Math.PI) * 0.19;
  h.pitch = Math.sin(lift * Math.PI) * 0.13;

  h.muzzleX = h.x + 0.59;
  h.muzzleY = h.y + 0.31;
  h.state = h.behavior = lift > 0.04 ? 'launch' : 'resting';

  dog.sleeping = progress < 0.27;
  dog.state = dog.behavior = dog.mode = dog.sleeping
    ? 'sleep' : progress < 0.71 ? 'wake' : 'brace';

  const desiredFlight = director
    ? Math.max(number(cue.flight, 0.08), lift * 1.37)
    : 0.07 + lift * 1.31;

  state.flight = damp(state.flight, desiredFlight, 12.1, dt);
  state.speedNormalized = state.flight;

  state.speed = lerp(
    0, FLIGHT.launchSpeed ?? 160,
    smooth(0.03, 1.31, state.flight)
  );

  if (!state._launchEmitted && progress >= captureEnd) {
    state._launchEmitted = true;

    state.emit(EVENT.LAUNCH, {
      x: h.x,
      y: h.y,
      strength: 1,
      duration: duration * (1 - captureEnd)
    });
  }

  if (!state._boostEmitted && progress >= 0.76) {
    state._boostEmitted = true;

    state.emit(EVENT.BOOST, {
      x: h.x,
      y: h.y,
      strength: 1.49,
      speed: FLIGHT.launchSpeed
    });
  }

  if (!director && progress >= 1) {
    flightStart(state);
    releaseHook(state);

    startStage(state, 1, {
      placeHero: false,
      clearPickups: true
    });
  }
}

function endSpecial(state) {
  if (state.special.active) {
    state.emit(EVENT.SPECIAL_END, {
      id: state.special.id,
      hits: state.special.hits,
      x: state.special.x,
      y: state.special.y
    });
  }

  state.special.active = false;
  state.special.released = false;
  state.special.strength = 0;
  state.special.timeScale = 1;
  state.timeScale = 1;
}

function enterVictory(state) {
  if (state.victory) return;

  state.victory = true;
  state.finished = true;
  state.defeat = false;
  state.sunReleased = true;

  state.stats.stagesCleared = GAME.stageCount;

  const bonus = Math.max(0, Math.round(number(
    SCORING.victoryBonus, SCORING.clearBonus, 5000
  ) + state.hero.hp * number(SCORING.healthBonus, 350)));

  state.score += bonus;
  state.stats.score = state.score;

  endSpecial(state);
  changePhase(state, 'victory');

  state.restartTimer = GAME.restartDelay;
  state.hero.fireHeld = false;
  state.hero.vx = state.hero.vy = 0;

  resetDog(state, true);

  state.emit(EVENT.VICTORY, {
    score: state.score,
    bonus,
    kills: state.stats.kills,
    bestCombo: state.bestCombo,
    hp: state.hero.hp,
    duration: GAME.victoryDuration
  });

  clearEncounter(state);
  clearPool(state, ENTITY_KIND.PICKUP);
}

function enterDefeat(state) {
  if (state.defeat) return;

  state.defeat = true;
  state.finished = true;
  state.victory = false;

  state.hero.dead = true;
  state.hero.hp = state.hero.health = 0;
  state.hero.healthNormalized = 0;
  state.hero.fireHeld = false;
  state.hero.state = state.hero.behavior = 'defeated';

  endSpecial(state);

  state.restartTimer = GAME.restartDelay;

  changePhase(state, 'defeat');

  state.emit(EVENT.DEFEAT, {
    score: state.score,
    kills: state.stats.kills,
    bestCombo: state.bestCombo,
    x: state.hero.x,
    y: state.hero.y,
    duration: GAME.defeatDuration
  });
}

export function updateTransitions(state, dt) {
  if (state.mode === 'director') return;

  switch (state.phase) {
    case 'stage': {
      state.stageElapsed = Math.min(
        state.stageDuration, state.stageElapsed + dt
      );

      state.stageTime = state.stageElapsed;
      state.stageSimulationTime += dt;

      state.stageProgress = state.phaseProgress = saturate(
        state.stageElapsed / Math.max(0.01, state.stageDuration)
      );

      if (state.stageElapsed >= state.stageDuration - 1e-9) {
        advanceStage(state);
      }
      break;
    }

    case 'crossing': {
      state.transitionTime += dt;

      const t = saturate(
        state.transitionTime / Math.max(0.01, GAME.crossingDuration)
      );

      state.phaseProgress = t;
      state.flight = 1 + Math.sin(t * Math.PI) * 0.67;
      state.speedNormalized = state.flight;
      state.speed = lerp(
        FLIGHT.cruiseSpeed, FLIGHT.boostSpeed,
        Math.sin(t * Math.PI)
      );

      if (t >= 1 - 1e-9) {
        startStage(state, state.pendingStage || state.stage + 1, {
          keepFriendly: true
        });
      }
      break;
    }

    case 'boss':
    case 'bossApproach':
      state.stageSimulationTime += dt;

      if (state.boss.destroyed &&
        state.boss.destructionElapsed >= 2.57) {
        enterVictory(state);
      }
      break;

    case 'victory':
      state.restartTimer = Math.max(0, state.restartTimer - dt);

      state.phaseProgress = saturate(
        state.phaseTime / GAME.victoryDuration
      );

      state.flight = damp(state.flight, 0, 2.31, dt);
      state.speedNormalized = state.flight;
      state.speed = FLIGHT.cruiseSpeed * state.flight;

      if (state.phaseTime >= 1.11) {
        state.hero.x = damp(state.hero.x, 0, 3.1, dt);
        state.hero.y = damp(state.hero.y, 0, 3.1, dt);
        state.hero.bank = damp(state.hero.bank, 0, 5.1, dt);
        state.hero.pitch = damp(state.hero.pitch, 0, 5.1, dt);
      }
      break;

    case 'defeat':
      state.restartTimer = Math.max(0, state.restartTimer - dt);
      state.phaseProgress = saturate(
        state.phaseTime / GAME.defeatDuration
      );

      state.flight = damp(state.flight, 0.13, 1.81, dt);
      state.speedNormalized = state.flight;
      state.speed = FLIGHT.cruiseSpeed * state.flight;

      state.hero.bank = damp(state.hero.bank, 0.31, 1.71, dt);
      state.hero.pitch = damp(state.hero.pitch, -0.13, 1.71, dt);
      state.hero.impact = damp(state.hero.impact, 0, 4.1, dt);
      break;
  }
}

function directorPhase(t) {
  if (t < 6) return 'title';
  if (t < 9.25) return 'capture';
  if (t < 12) return 'launch';
  if (t < 48) return 'stage';
  if (t < 61) return 'boss';
  return 'epilogue';
}

function stageAt(t) {
  return t < 26 ? 1 : t < 40 ? 2 : t < 61 ? 3 : 1;
}

function applyDirectorCue(state, cue, t) {
  const oldPhase = state.phase;

  state.cue = cue;
  state.cueId = cue?.id ?? '';

  const start = cue?.start ?? t;
  const end = cue?.end ?? start + 1;

  state.cueProgress = saturate(
    (t - start) / Math.max(0.00001, end - start)
  );

  const phase = directorPhase(t);
  const stage = stageAt(t);

  if (phase === 'title') {
    if (oldPhase !== 'title') {
      changePhase(state, 'title');
      clearEncounter(state);
      clearPool(state, ENTITY_KIND.PICKUP);
      clearPool(state, ENTITY_KIND.DEBRIS);

      state.hero.active = true;
      state.hero.dead = false;
      state.finished = state.defeat = state.victory = false;

      placeAtRest(state);

      state.stage = state.stageId = 1;
      state.stageProgress = 0;
      state.stageElapsed = state.stageTime = 0;
      state.boss.active = state.boss.visible = false;
    }

    state.phaseProgress = saturate(t / 6);
    state.hookState = 'hidden';

    return;
  }

  if (phase === 'epilogue') {
    if (oldPhase !== phase) {
      clearEncounter(state);
      clearPool(state, ENTITY_KIND.PICKUP);
      clearPool(state, ENTITY_KIND.DEBRIS);

      changePhase(state, 'epilogue');

      state.hero.dead = false;
      state.hero.active = true;
      state.hero.hp = state.hero.health = Math.max(1, state.hero.hp);
      state.hero.healthNormalized = state.hero.hp / state.hero.maxHp;

      state.finished = false;
      state.defeat = false;
      state.victory = false;

      state.boss.active = false;
      state.boss.visible = false;
      state.boss.breakingApart = false;

      state.sunReleased = state.boss.sunReleased || state.boss.destroyed;

      state.stage = state.stageId = 1;
      state.stageElapsed = state.stageTime = 0;
      state.stageProgress = 0;

      placeAtRest(state);

      state.emit(EVENT.EPILOGUE, {
        score: state.score,
        kills: state.stats.kills,
        sunReleased: state.sunReleased,
        duration: 3
      });
    }

    state.phaseProgress = saturate((t - 61) / 3);
    return;
  }

  // Do not repeatedly restart the encounter after a failed simulation.
  if (state.defeat) return;

  if (phase === 'capture' || phase === 'launch') {
    if (oldPhase !== phase) {
      changePhase(state, phase);

      if (phase === 'capture') {
        state.emit(EVENT.CAPTURE, {
          x: state.hero.x,
          y: state.hero.y,
          duration: 3.25
        });
      }
    }
    return;
  }

  if (phase === 'stage') {
    const elapsed = Math.max(0, t - STARTS[stage]);

    if (state.stage !== stage || oldPhase !== 'stage') {
      const fromLaunch = ['launch', 'capture', 'title'].includes(oldPhase);

      if (oldPhase === 'stage' && state.stage !== stage) {
        state.stats.stagesCleared = Math.max(
          state.stats.stagesCleared, state.stage
        );

        state.emit(EVENT.STAGE_CLEAR, {
          stage: state.stage,
          nextStage: stage,
          score: state.score,
          combo: state.combo
        });

        state.emit(EVENT.CROSSING, {
          from: state.stage,
          to: stage,
          duration: 0.49
        });
      }

      if (fromLaunch) {
        flightStart(state);
        releaseHook(state);
      }

      startStage(state, stage, {
        elapsed,
        placeHero: false,
        keepFriendly: false
      });
    }

    state.stageElapsed = state.stageTime = elapsed;
    state.stageDuration = durationOf(stage, 'director');
    state.stageProgress = state.phaseProgress = saturate(
      elapsed / state.stageDuration
    );

    if (stage === 2 && !state.fetchTriggered && t >= 29.16) {
      state.dog.fetchRequested = true;
    }

    return;
  }

  if (phase === 'boss') {
    if (!state.bossStarted) {
      state.stats.stagesCleared = GAME.stageCount;

      state.emit(EVENT.STAGE_CLEAR, {
        stage: 3,
        nextStage: 'boss',
        score: state.score,
        combo: state.combo
      });

      beginBoss(state);
    }

    state.stage = state.stageId = 3;
    state.stageProgress = 1;
    state.stageElapsed = state.stageTime = 8;
    state.phaseProgress = saturate((t - 48) / 13);

    state.hookState = 'hidden';
    state.bossDestroyed = Boolean(state.boss.destroyed);
  }
}

function updateFlightSpeed(state, dt) {
  const data = getStage(state.stage);

  const desired = state.mode === 'director'
    ? number(state.cue?.flight, state.phase === 'boss' ? 1.03 : 1)
    : state.phase === 'boss' ? 0.91 : 1;

  state.flight = damp(
    state.flight, clamp(desired, 0, 2), 8.7, dt
  );

  state.speedNormalized = state.flight;
  state.speed = number(data.speed, FLIGHT.cruiseSpeed, 82) * state.flight;
}

function updateRest(state, dt) {
  const h = state.hero;

  h.age += dt;
  h.picking = 0.37 + Math.sin(state.time * 9.43) * 0.13;
  h.bank = damp(h.bank, 0, 7.1, dt);
  h.pitch = damp(h.pitch, 0, 7.1, dt);
  h.impact = damp(h.impact, 0, 7.1, dt);

  h.state = h.behavior = 'resting';

  state.flight = state.speed = state.speedNormalized = 0;

  updateClementine(state, dt);
}

function clearRecord(record) {
  for (const key of Object.keys(record)) delete record[key];
}

function snapshotList(source, destination, alpha, cache) {
  let count = 0;

  for (const entity of source) {
    if (!entity.active || entity.removed || entity.dead ||
      entity.destroyed || entity.visible === false ||
      entity.delay > 0 || entity.broken) continue;

    let record = cache[count];

    if (!record) {
      record = {};
      cache[count] = record;
    } else if (record.id !== entity.id ||
      record.kind !== entity.kind ||
      record.generation !== entity.generation) {
      clearRecord(record);
    }

    interpolateEntity(entity, alpha, record);
    destination[count++] = record;
  }

  destination.length = count;
}

function snapshotBoss(boss, alpha, out) {
  interpolateEntity(boss, alpha, out);

  out.parts ??= [];

  for (let i = 0; i < boss.parts.length; i++) {
    out.parts[i] = interpolateEntity(
      boss.parts[i], alpha, out.parts[i] ?? {}
    );
  }

  out.parts.length = boss.parts.length;

  out.upper = out.parts.upper = out.parts[0];
  out.lower = out.parts.lower = out.parts[1];
  out.core = out.parts.core = out.parts[2];

  out.components = out.parts;
  out.drives ??= [];
  out.drives[0] = out.upper;
  out.drives[1] = out.lower;
  out.drives.length = 2;
}

const LISTS = [
  'enemies', 'friendly', 'hostile',
  'hazards', 'pickups', 'debris', 'tethers'
];

export function makeRenderSnapshot() {
  const hero = {};
  const dog = {};
  const boss = { parts: [], drives: [] };

  const result = {
    mode: 'director',
    seed: 0,
    epoch: 0,
    tick: 0,
    alpha: 0,

    time: 0,
    simulationTime: 0,
    presentationTime: 0,
    directorTime: 0,

    phase: 'title',
    phaseTime: 0,
    phaseProgress: 0,

    stage: 1,
    stageId: 1,
    stageName: '',
    stageKey: '',
    stageData: null,
    stageTime: 0,
    stageElapsed: 0,
    stageDuration: 0,
    stageProgress: 0,

    flight: 0,
    speed: 0,
    speedNormalized: 0,
    distance: 0,
    travelDistance: 0,

    score: 0,
    combo: 0,
    comboTime: 0,
    comboMultiplier: 1,
    bestCombo: 0,

    hero,
    player: hero,
    dog,
    clementine: dog,
    boss,
    special: {},

    projectiles: [],
    entities: [],
    stats: {},
    bounds: {},
    environment: null,

    cue: null,
    cueId: '',
    cueProgress: 0,

    paused: false,
    finished: false,
    victory: false,
    defeat: false,
    bossStarted: false,
    bossDestroyed: false,
    sunReleased: false,

    hookState: 'hidden',
    hookProgress: 0,
    hookReleased: false,
    launchProgress: 0,

    timeScale: 1,
    restartTimer: 0
  };

  const cache = {};

  for (const name of LISTS) {
    result[name] = [];
    cache[name] = [];
  }

  result.opponents = result.enemies;
  result.notes = result.playerShots = result.friendly;
  result.enemyShots = result.hostile;
  result.mines = result.hazards;

  Object.defineProperty(result, '_cache', {
    enumerable: false,
    value: cache
  });

  return result;
}

const SNAPSHOT_FIELDS = [
  'mode', 'seed', 'epoch', 'tick',
  'presentationTime', 'directorTime', 'runTime', 'elapsed',
  'phase', 'previousPhase', 'phaseTime', 'phaseProgress',
  'stage', 'stageId', 'stageTime', 'stageElapsed',
  'stageDuration', 'stageProgress', 'stageSimulationTime',
  'flight', 'speed', 'speedNormalized',
  'score', 'combo', 'comboTime', 'comboTimer',
  'comboMultiplier', 'bestCombo',
  'waveIndex', 'wavesRemaining', 'encounterComplete', 'difficulty',
  'cue', 'cueId', 'cueProgress',
  'paused', 'finished', 'victory', 'defeat',
  'bossStarted', 'bossDestroyed', 'sunReleased',
  'hookState', 'hookProgress', 'hookReleased', 'launchProgress',
  'timeScale', 'restartTimer', 'pendingStage', 'transitionTime'
];

function writeSnapshot(state, alpha, out) {
  const t = saturate(alpha);

  if (!out?._cache) {
    const template = makeRenderSnapshot();

    if (out && typeof out === 'object') {
      Object.assign(out, template);

      Object.defineProperty(out, '_cache', {
        enumerable: false,
        value: template._cache
      });
    } else {
      out = template;
    }
  }

  if (out.epoch !== state.epoch) {
    clearRecord(out.hero);
    clearRecord(out.dog);
    clearRecord(out.boss);
    clearRecord(out.special);

    for (const name of LISTS) {
      for (const record of out._cache[name]) clearRecord(record);
    }
  }

  for (const key of SNAPSHOT_FIELDS) out[key] = state[key];

  out.alpha = t;

  out.time = out.simulationTime = Math.max(
    0, state.time - (1 - t) * state.stepDt
  );

  const data = getStage(state.stage);

  out.stageData = data;
  out.stageName = data.name;
  out.stageKey = data.key;
  out.stageId = state.stage;

  out.distance = out.travelDistance = lerp(
    state.previousTravelDistance,
    state.travelDistance,
    t
  );

  out.multiplier = state.comboMultiplier;
  out.hook = state.hookState;

  out.portrait = state.phase === 'title' ||
    state.phase === 'epilogue' || state.phase === 'victory';

  out.combat = COMBAT.has(state.phase);

  interpolateEntity(state.hero, t, out.hero);
  interpolateEntity(state.dog, t, out.dog);
  snapshotBoss(state.boss, t, out.boss);

  Object.assign(out.special, state.special);

  out.special.radius = lerp(
    state.special.previousRadius ?? state.special.radius,
    state.special.radius, t
  );

  out.hp = out.health = state.hero.hp;
  out.maxHp = out.maxHealth = state.hero.maxHp;
  out.charge = state.hero.charge;
  out.maxCharge = state.hero.maxCharge;
  out.specialReady = state.hero.specialReady;

  Object.assign(out.stats, state.stats);
  Object.assign(out.bounds, state.bounds);

  for (const name of LISTS) {
    snapshotList(state[name], out[name], t, out._cache[name]);
  }

  out.projectiles.length = 0;

  for (const shot of out.friendly) out.projectiles.push(shot);
  for (const shot of out.hostile) out.projectiles.push(shot);

  out.entities.length = 0;

  for (const name of LISTS) {
    for (const entity of out[name]) out.entities.push(entity);
  }

  out.environment = sampleEnvironment(state.stage, state.stageProgress);

  return out;
}

export function createGame(options = {}) {
  const state = createSimulationState({
    ...options,
    mode: options.mode ?? 'director',
    seed: options.seed ?? GAME.directorSeed
  });

  const collisionWorld = createCollisionWorld(
    state.bounds, options.cellSize ?? 0.78
  );

  const encounters = createEncounterController({
    stage: 1,
    mode: state.mode,
    seed: state.seed,
    waves: options.waves,
    reserveWaves: false
  });

  const exchange = createExchangeController(spawnFormation);

  state.encounters = encounters;
  state.collisionWorld = collisionWorld;
  state.exchange = exchange;

  const input = makeCommand();
  const reusableSnapshot = makeRenderSnapshot();

  let disposed = false;
  let externalCue = null;
  let externalCueTime = null;
  let lastDirectorTime = 0;

  function reset(mode = state.mode, seed) {
    if (disposed) return state;

    const nextMode = mode === 'player' || mode === 'manual'
      ? 'player' : 'director';

    const nextSeed = seed ?? (
      nextMode === 'director'
        ? GAME.directorSeed : options.playerSeed ?? GAME.seed
    );

    state.mode = nextMode;

    resetSimulationState(state, nextSeed);

    state.encounters = encounters;
    state.collisionWorld = collisionWorld;
    state.exchange = exchange;

    collisionWorld.clear();
    encounters.reset(1, nextMode, nextSeed);
    exchange.leave();

    state._launchEmitted = false;
    state._boostEmitted = false;
    state._lastFire = false;
    state._directorDefeat = false;

    externalCue = null;
    externalCueTime = null;
    lastDirectorTime = 0;

    Object.assign(input, makeCommand());
    state.lastCommand = input;

    placeAtRest(state);

    state.stageDuration = durationOf(1, nextMode);

    state.emit(EVENT.RESET, {
      seed: state.seed,
      mode: state.mode,
      epoch: state.epoch
    });

    if (nextMode === 'director') {
      state.cue = findCue(0);
      state.cueId = state.cue?.id ?? 'porch';
    } else {
      changePhase(state, 'launch');

      state.emit(EVENT.CAPTURE, {
        x: 0,
        y: 0,
        duration: GAME.playerLaunchDuration
      });
    }

    return state;
  }

  function startPlayerRun(seed = options.playerSeed ?? GAME.seed) {
    reset('player', seed);

    state.emit(EVENT.MODE, {
      mode: 'player',
      reason: 'start'
    });

    return state;
  }

  function takeControl() {
    if (disposed || state.mode === 'player') return state;

    if (state.phase === 'title' ||
      state.phase === 'capture' ||
      state.phase === 'launch' ||
      FINISHED.has(state.phase) ||
      state.hero.dead || state.boss.destroyed) {
      return startPlayerRun();
    }

    const progress = state.stageProgress;

    state.mode = 'player';
    state.cue = null;
    state.cueId = '';
    state.cueProgress = 0;

    state.finished = false;
    state.defeat = false;
    state.victory = false;
    state.paused = false;

    state.timeScale = state.special.active
      ? state.special.timeScale : 1;

    externalCue = null;
    externalCueTime = null;

    exchange.leave();

    if (state.phase === 'stage') {
      state.stageDuration = durationOf(state.stage, 'player');

      state.stageElapsed = state.stageTime =
        progress * state.stageDuration;

      state.stageStartTime = state.time - state.stageElapsed;

      encounters.reset(
        state.stage, 'player',
        hash32(state.seed ^ Math.imul(state.stage, 0x1b873593))
      );

      encounters.seek(state.stageElapsed);

      state.waveIndex = encounters.cursor;
      state.wavesRemaining = encounters.getRemaining();
      state.encounterComplete = encounters.isComplete();
    }

    if (state.phase === 'boss' && state.boss.active) {
      const boss = state.boss;

      boss.encounterTime = Math.max(
        0,
        (boss.approachProgress ?? 0) * (boss.entryDuration ?? 1.19)
      );

      if (boss.approachProgress >= 1) {
        boss.startX = boss.x;
        boss.startY = boss.y;
      }
    }

    state.hero.invulnerable = Math.max(
      state.hero.invulnerable, 0.73
    );

    state.emit(EVENT.MODE, {
      mode: 'player',
      reason: 'takeover',
      stage: state.stage,
      progress
    });

    return state;
  }

  function returnToDirector(seed = GAME.directorSeed) {
    reset('director', seed);

    state.emit(EVENT.MODE, {
      mode: 'director',
      reason: 'inactivity'
    });

    return state;
  }

  function setDirectorCue(value) {
    if (disposed || state.mode !== 'director') return;

    if (typeof value === 'number') {
      externalCueTime = wrapTime(value);
      externalCue = findCue(externalCueTime);
    } else if (value?.cue) {
      externalCue = value.cue;

      const supplied = value.directorTime ??
        value.loopTime ?? value.presentationTime ?? value.time;

      externalCueTime = Number.isFinite(supplied)
        ? wrapTime(supplied) : null;
    } else {
      externalCue = value ?? null;
      externalCueTime = null;
    }

    if (externalCue) state.cue = externalCue;
  }

  function resolveDirectorTime(dt, context) {
    const presentation = context.presentation ?? {};

    const supplied = context.directorTime ??
      context.loopTime ??
      presentation.directorTime ??
      presentation.loopTime ??
      presentation.time ??
      context.presentationTime ??
      externalCueTime;

    if (Number.isFinite(supplied)) return wrapTime(supplied);

    const scale = Math.max(0.025, number(
      context.timeScale, context.scale, state.timeScale, 1
    ));

    return wrapTime(state.directorTime + number(
      context.presentationDelta, context.realDelta, dt / scale
    ));
  }

  function updateDirectorClock(t, context) {
    state.directorTime = state.presentationTime = t;
    lastDirectorTime = t;

    const candidate = context.cue ??
      context.presentation?.cue ?? externalCue;

    const cue = candidate &&
      (candidate.start == null || t >= candidate.start) &&
      (candidate.end == null || t < candidate.end)
      ? candidate : findCue(t);

    state.timeScale = number(
      context.timeScale,
      context.scale,
      context.presentation?.timeScale,
      getTimeScale(t),
      1
    );

    applyDirectorCue(state, cue, t);

    externalCueTime = null;
  }

  function collide() {
    collisionWorld.rebuild(state);
    collisionWorld.collectContacts(state, state.contacts);
    resolveContacts(state, state.contacts);
  }

  function combatStep(command, dt) {
    state.difficulty = getDifficulty(
      state.stage, state.stageElapsed, state.mode
    ) ?? 1;

    updateFlightSpeed(state, dt);

    if (state.phase === 'stage') {
      if (state.mode === 'director') state.stageSimulationTime += dt;

      if (state.mode === 'director' && state.stage === 3 &&
        !options.waves?.[3]) {
        exchange.update(state);
      } else {
        encounters.update(state, dt);
      }
    }

    updateFlight(state, command, dt);
    updateOpponents(state, dt);
    updateClementine(state, dt);

    if (state.boss.destroyed) {
      command.fire = false;
      command.firePressed = false;
      command.special = false;
    }

    updateWeapons(state, command, dt);
    updateSpecial(state, dt);
    updateProjectiles(state, dt);

    collide();
    updateScoring(state, dt);

    if (state.hero.dead) enterDefeat(state);
  }

  function playerStep(command, dt) {
    switch (state.phase) {
      case 'launch':
      case 'capture':
        updateLaunch(state, dt);
        updateClementine(state, dt);

        if (state.phase === 'launch' &&
          state.launchProgress < 0.27) {
          state.dog.sleeping = true;
          state.dog.mode = state.dog.state = state.dog.behavior = 'sleep';
        }
        break;

      case 'stage':
      case 'boss':
      case 'bossApproach':
        combatStep(command, dt);

        if (!state.defeat) updateTransitions(state, dt);
        break;

      case 'crossing':
        updateFlight(state, command, dt);
        updateClementine(state, dt);
        updateWeapons(state, command, dt);
        updateSpecial(state, dt);
        updateProjectiles(state, dt);

        // Salvage remains collectible through the crossing.
        collide();

        updateScoring(state, dt);
        updateTransitions(state, dt);
        break;

      case 'victory':
        updateTransitions(state, dt);
        updateClementine(state, dt);
        updateProjectiles(state, dt);

        if (state.boss.breakingApart) {
          updateBossAI(state.boss, state, dt);
        }
        break;

      case 'defeat':
        updateTransitions(state, dt);
        updateClementine(state, dt);
        updateProjectiles(state, dt);
        break;

      default:
        updateRest(state, dt);
    }

    state.timeScale = state.special.active
      ? state.special.timeScale : 1;
  }

  function directorStep(command, dt) {
    switch (state.phase) {
      case 'title':
      case 'epilogue':
        updateRest(state, dt);
        break;

      case 'capture':
      case 'launch':
        updateLaunch(state, dt);
        updateClementine(state, dt);

        if (state.launchProgress < 0.27) {
          state.dog.sleeping = true;
          state.dog.mode = state.dog.state = state.dog.behavior = 'sleep';
        }
        break;

      case 'stage':
      case 'boss':
        if (!state.hero.dead) combatStep(command, dt);
        break;

      case 'defeat':
        updateProjectiles(state, dt);
        updateClementine(state, dt);

        if (state.boss.breakingApart) {
          updateBossAI(state.boss, state, dt);
        }
        break;

      default:
        updateRest(state, dt);
    }
  }

  function step(command = input, dt = GAME.fixedStep, context = {}) {
    if (disposed || state.paused || context.paused ||
      !Number.isFinite(dt) || dt <= 0) {
      return state;
    }

    dt = Math.min(dt, 0.05);

    let directorTime = 0;

    if (state.mode === 'director') {
      directorTime = resolveDirectorTime(dt, context);

      if (directorTime < lastDirectorTime - 0.5 &&
        (lastDirectorTime > 60 || context.wrapped || context.loopWrapped)) {
        reset('director', state.seed);
      }
    }

    if (command !== input) {
      copyCommand(input, command ?? makeCommand());
    }

    const fireEdge = input.firePressed || input.fire && !state._lastFire;

    state._lastFire = Boolean(input.fire);

    if (state.mode === 'player' && FINISHED.has(state.phase) &&
      state.restartTimer <= 0 &&
      (fireEdge || input.special || context.restart)) {
      const nextSeed = options.repeatPlayerSeed
        ? state.seed : hash32(state.seed ^ 0x4a19b73);

      startPlayerRun(nextSeed);

      state.emit(EVENT.RESTART, {
        mode: 'player',
        seed: nextSeed
      });

      return state;
    }

    beginSimulationStep(state);

    state.stepDt = dt;
    state.time += dt;
    state.simulationTime = state.time;
    state.elapsed += dt;
    state.runTime += dt;
    state.phaseTime += dt;

    if (state.mode === 'director') {
      updateDirectorClock(directorTime, context);
      directorStep(input, dt);
    } else {
      state.presentationTime = number(
        context.presentationTime,
        state.presentationTime + dt / Math.max(0.025, state.timeScale)
      );

      playerStep(input, dt);
    }

    state.travelDistance += Math.max(0, state.speed) * dt;
    state.distance = state.travelDistance;
    state.lastCommand = input;

    return state;
  }

  function getStatus() {
    return {
      mode: state.mode,
      phase: state.phase,
      stage: state.stage,
      stageName: getStage(state.stage).name,

      time: state.time,
      presentationTime: state.presentationTime,
      directorTime: state.directorTime,

      stageTime: state.stageTime,
      stageProgress: state.stageProgress,

      score: state.score,
      combo: state.combo,
      multiplier: state.comboMultiplier,
      bestCombo: state.bestCombo,

      hp: state.hero.hp,
      maxHp: state.hero.maxHp,

      charge: state.hero.charge,
      maxCharge: state.hero.maxCharge,
      specialReady: state.hero.specialReady,
      specialActive: state.special.active,

      enemies: state.enemies.length,
      friendly: state.friendly.length,
      hostile: state.hostile.length,
      hazards: state.hazards.length,
      pickups: state.pickups.length,

      waveIndex: state.waveIndex,
      wavesRemaining: state.wavesRemaining,

      bossActive: state.boss.active,
      bossPhase: state.boss.phase,
      bossHp: state.boss.hp,
      bossMaxHp: state.boss.maxHp,
      bossDestroyed: state.bossDestroyed,

      paused: state.paused,
      finished: state.finished,
      victory: state.victory,
      defeat: state.defeat,

      canRestart: state.finished && state.restartTimer <= 0,
      timeScale: state.timeScale,
      seed: state.seed,
      tick: state.tick
    };
  }

  function setBounds(bounds) {
    if (!bounds) return state.bounds;

    const next = { ...state.bounds };

    for (const key of [
      'left', 'right', 'bottom', 'top',
      'heroLeft', 'heroRight', 'heroBottom', 'heroTop'
    ]) {
      if (Number.isFinite(bounds[key])) next[key] = bounds[key];
    }

    if (next.left >= next.right || next.bottom >= next.top) {
      throw new RangeError('Flight bounds must have positive dimensions.');
    }

    next.heroLeft = clamp(next.heroLeft, next.left, next.right);
    next.heroRight = clamp(next.heroRight, next.heroLeft, next.right);
    next.heroBottom = clamp(next.heroBottom, next.bottom, next.top);
    next.heroTop = clamp(next.heroTop, next.heroBottom, next.top);

    next.width = next.right - next.left;
    next.height = next.top - next.bottom;
    next.halfWidth = next.width * 0.5;
    next.halfHeight = next.height * 0.5;

    Object.assign(state.bounds, next);

    collisionWorld.clear();

    if (COMBAT.has(state.phase) || state.phase === 'crossing') {
      clampToFlightBounds(state.hero, state.bounds);
      syncPrevious(state.hero);
    }

    return state.bounds;
  }

  function dispose() {
    if (disposed) return;

    disposed = true;
    collisionWorld.clear();

    for (const kind of state.poolKinds) state.pools[kind].clear();

    state.byId.clear();
    state.events.clear();
    state.contacts.length = 0;

    externalCue = null;
    externalCueTime = null;

    state.paused = true;
  }

  const api = {
    state,
    reset,
    startPlayerRun,
    takeControl,
    returnToDirector,
    step,
    setDirectorCue,
    getStatus,
    dispose,
    setBounds,

    snapshot(alpha = 1, out = reusableSnapshot) {
      return writeSnapshot(state, alpha, out);
    },

    drainEvents(visitor) {
      return state.events.drain(visitor);
    },

    setPaused(value) {
      state.paused = Boolean(value);
      return state.paused;
    },

    get collisionWorld() { return collisionWorld; },
    get encounters() { return encounters; },
    get mode() { return state.mode; },
    get phase() { return state.phase; },
    get paused() { return state.paused; },
    get timeScale() { return state.timeScale; },
    get disposed() { return disposed; },

    resolve(handle) {
      return resolveHandle(state, handle);
    },

    getMetrics() {
      const pools = {};

      for (const kind of state.poolKinds) {
        const pool = state.pools[kind];

        pools[kind] = {
          count: pool.count,
          capacity: pool.capacity,
          highWater: pool.highWater,
          rejected: pool.rejected
        };
      }

      return {
        tick: state.tick,
        time: state.time,
        pools,
        contacts: state.contacts.length,
        occupiedCells: collisionWorld.occupiedCells,
        queuedEvents: state.events.length,
        droppedEvents: state.events.dropped
      };
    }
  };

  reset(
    options.mode ?? 'director',
    options.seed ?? (
      options.mode === 'player' || options.mode === 'manual'
        ? GAME.seed : GAME.directorSeed
    )
  );

  return api;
}