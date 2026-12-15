import {
  TAU, clamp, saturate, lerp, smooth, damp, hash32
} from '../core/math.js';

import { makeCommand, copyCommand } from '../core/input.js';

import {
  GAME, FLIGHT, HERO, NOTES, SPECIAL
} from '../data/game.js';

import {
  LOOP_SECONDS, findCue, getTimeScale
} from '../data/cues.js';

import {
  ENTITY_KIND, EVENT
} from '../sim/entities.js';

import {
  getThreatPrediction
} from '../sim/opponents.js';

import {
  pointSegmentDistanceSq
} from '../sim/collisions.js';

import {
  selectTarget
} from '../sim/combat.js';

const EPSILON = 1e-6;
const SAMPLE_COUNT = 8;

const DIRECTIONS = [
  [0, 0],
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [0.707107, 0.707107], [0.707107, -0.707107],
  [-0.707107, 0.707107], [-0.707107, -0.707107],
  [0.382683, 0.92388], [0.382683, -0.92388],
  [-0.382683, 0.92388], [-0.382683, -0.92388],
  [0.92388, 0.382683], [0.92388, -0.382683],
  [-0.92388, 0.382683], [-0.92388, -0.382683]
];

function number(...values) {
  for (const value of values) {
    if (Number.isFinite(value)) return value;
  }

  return 0;
}

function valid(entity) {
  return entity && entity.active !== false &&
    !entity.dead && !entity.destroyed &&
    !entity.removed && !(entity.delay > 0) &&
    entity.visible !== false;
}

function radius(entity) {
  return entity.hitRadius ?? entity.radius ?? 0.1;
}

function noteSpeed() {
  return number(
    NOTES.speed, NOTES.projectileSpeed, NOTES.noteSpeed, 17.3
  );
}

function noteInterval() {
  return Math.max(0.025, number(
    NOTES.fireInterval, NOTES.interval,
    NOTES.cooldown, NOTES.shotInterval,
    1 / Math.max(1, number(
      NOTES.fireRate, NOTES.rate, NOTES.shotsPerSecond, 10
    ))
  ));
}

function normalizeCommand(x, y, out) {
  const length = Math.hypot(x, y);
  const scale = length > 1 ? 1 / length : 1;

  out.x = x * scale;
  out.y = y * scale;

  return out;
}

function ballisticPosition(entity, time, out) {
  if (entity.kind === ENTITY_KIND.ENEMY) {
    return getThreatPrediction(entity, time, out);
  }

  const curve = entity.curve ?? 0;

  if (Math.abs(curve) > 0.0001 &&
    Number.isFinite(entity.angle)) {
    const angle = entity.angle;
    const end = angle + curve * time;
    const speed = entity.speed ?? Math.hypot(entity.vx, entity.vy);

    out.x = entity.x +
      (Math.sin(end) - Math.sin(angle)) * speed / curve;

    out.y = entity.y -
      (Math.cos(end) - Math.cos(angle)) * speed / curve;
  } else {
    out.x = entity.x + (entity.vx ?? 0) * time;
    out.y = entity.y + (entity.vy ?? 0) * time;
  }

  out.radius = radius(entity);
  return out;
}

function threatWeight(object) {
  if (object.kind === ENTITY_KIND.HOSTILE) return 1.12;
  if (object.kind === ENTITY_KIND.HAZARD) return 1.38;
  if (object.kind === ENTITY_KIND.TETHER) return 1.42;
  if (object.type === 'clasp') return 1.31;
  if (object.type === 'needle') return 1.15;

  return 1;
}

function threatEligible(object, horizon) {
  if (!valid(object)) return false;

  if (object.kind === ENTITY_KIND.HAZARD &&
    !object.armed &&
    object.age + horizon < (object.armTime ?? 0)) {
    return false;
  }

  if (object.kind === ENTITY_KIND.TETHER) {
    return !object.broken &&
      (object.armed ||
        object.age + horizon >= (object.warmup ?? 0));
  }

  return object.armed !== false ||
    object.kind === ENTITY_KIND.ENEMY ||
    object.kind === ENTITY_KIND.HAZARD;
}

function projectedDistance(object, x, y, horizon, temporary) {
  if (object.kind === ENTITY_KIND.TETHER) {
    const ax = object.ax +
      (object.ax - (object.pax ?? object.ax)) * horizon /
        GAME.fixedStep;

    const ay = object.ay +
      (object.ay - (object.pay ?? object.ay)) * horizon /
        GAME.fixedStep;

    const bx = object.bx +
      (object.bx - (object.pbx ?? object.bx)) * horizon /
        GAME.fixedStep;

    const by = object.by +
      (object.by - (object.pby ?? object.by)) * horizon /
        GAME.fixedStep;

    return Math.sqrt(pointSegmentDistanceSq(
      x, y, ax, ay, bx, by
    ));
  }

  ballisticPosition(object, horizon, temporary);

  return Math.hypot(
    temporary.x - x,
    temporary.y - y
  );
}

export function estimateThreats(
  state,
  position = state.hero,
  horizon = 0.4
) {
  const hero = state.hero;
  const temporary = {};

  const result = {
    danger: 0,
    risk: 0,
    nearest: Infinity,
    clearance: Infinity,
    count: 0,
    imminent: 0,
    grazes: 0,
    closest: null,
    escapeX: 0,
    escapeY: 0
  };

  const x = position.x ?? hero.x;
  const y = position.y ?? hero.y;

  for (const list of [
    state.hostile, state.enemies,
    state.hazards, state.tethers
  ]) {
    for (const object of list) {
      if (!threatEligible(object, horizon)) continue;

      const distance = projectedDistance(
        object, x, y, horizon, temporary
      );

      const clearance = distance -
        radius(hero) - radius(object);

      if (clearance < result.clearance) {
        result.nearest = distance;
        result.clearance = clearance;
        result.closest = object;
      }

      if (clearance > 1.31) continue;

      const weight = threatWeight(object);

      result.count++;

      if (clearance < 0.09) result.imminent++;
      else if (clearance < 0.36) result.grazes++;

      const danger = clearance < 0
        ? 15 + Math.abs(clearance) * 30
        : Math.exp(-clearance * 5.1);

      result.danger += danger * weight;

      const dx = x - (temporary.x ?? object.x);
      const dy = y - (temporary.y ?? object.y);
      const length = Math.max(0.001, Math.hypot(dx, dy));

      result.escapeX += dx / length * danger;
      result.escapeY += dy / length * danger;
    }
  }

  result.risk = result.danger;

  return result;
}

export function choosePriorityTarget(state, cue = state.cue ?? {}) {
  const hero = state.hero;
  const boss = state.boss;

  if (boss.active && !boss.destroyed) {
    let preferred = null;

    for (const part of boss.parts) {
      if (!valid(part) || !part.vulnerable || part.hp <= 0) continue;

      if (!preferred ||
        part.id === 'core' ||
        part.hp < preferred.hp) {
        preferred = part;
      }
    }

    if (preferred) return preferred;

    if (!boss.upper.destroyed) return boss.upper;
    if (!boss.lower.destroyed) return boss.lower;

    return boss.core;
  }

  let best = null;
  let bestScore = -Infinity;

  const speed = noteSpeed();
  const fetching = state.dog.fetching;

  for (const enemy of state.enemies) {
    if (!valid(enemy) ||
      enemy.x < hero.x + 0.16 ||
      enemy.x > state.bounds.right + 0.81) continue;

    const dx = enemy.x - hero.muzzleX;
    const dy = enemy.y - hero.muzzleY;
    const distance = Math.hypot(dx, dy);
    const lead = clamp(distance / speed, 0, 0.49);

    const futureX = dx + enemy.vx * lead;
    const futureY = dy + enemy.vy * lead;

    if (futureX < -0.23) continue;

    const alignment = Math.abs(futureY) /
      Math.max(0.53, futureX + 0.51);

    let score =
      3.17 - alignment * 3.47 -
      distance * 0.13 -
      Math.abs(futureY) * 0.19;

    if (enemy.id === hero.targetId) score += 0.53;
    if (enemy.behavior === 'capture') score += 2.31;
    if (enemy.behavior === 'pass') score += 1.41;
    if (enemy.type === 'needle') score += 0.31;
    if (enemy.type === 'bell') score += 0.37;
    if (enemy.type === 'crown') score += 0.39;

    if (enemy.shieldActive) score -= 0.47;
    if (enemy.hp <= 1.01) score += 0.72;

    score += (enemy.telegraph ?? 0) * 0.93;

    if (fetching && (
      enemy.id === state.dog.targetId ||
      enemy.tetherId === state.dog.targetId
    )) score -= 5.1;

    if ((cue.fetch || cue.dog === 'fetch') &&
      enemy.type === 'suture') {
      score -= 1.9;
    }

    if (score > bestScore) {
      bestScore = score;
      best = enemy;
    }
  }

  for (const mine of state.hazards) {
    if (!valid(mine) || !mine.armed) continue;

    const dx = mine.x - hero.x;
    const dy = mine.y - hero.y;

    if (dx < 0.13 || dx > 3.71) continue;

    const score = 3.9 - Math.hypot(dx, dy) * 0.73;

    if (score > bestScore) {
      bestScore = score;
      best = mine;
    }
  }

  return best;
}

function choosePickup(state, cue) {
  const hero = state.hero;
  let best = null;
  let value = -Infinity;

  for (const pickup of state.pickups) {
    if (!valid(pickup)) continue;

    const dx = pickup.x - hero.x;
    const dy = pickup.y - hero.y;

    if (dx < -1.37 || dx > 6.43) continue;

    const type = pickup.pickupType ?? pickup.type;
    const distance = Math.hypot(dx, dy);

    let score =
      (type === 'tea'
        ? hero.hp < hero.maxHp ? 5.9 : 0.73
        : type === 'capo' ? 3.13 : 2.91) -
      distance * 0.51;

    if (cue?.favorPickups) score += 1.7;
    if (pickup.attracted) score -= 1.2;

    if (state.stage === 3 && state.stageElapsed > 5.1) {
      score += type === 'capo' ? 0.17 : 0.41;
    }

    if (score > value) {
      value = score;
      best = pickup;
    }
  }

  return value > 0.29 ? best : null;
}

function buildThreatCache(state, horizon, cache) {
  const hero = state.hero;
  const temporary = cache.temporary;

  cache.count = 0;
  cache.horizon = horizon;

  for (const list of [
    state.hostile, state.enemies,
    state.hazards, state.tethers
  ]) {
    for (const object of list) {
      if (!threatEligible(object, horizon)) continue;

      const cable = object.kind === ENTITY_KIND.TETHER;

      if (!cable) {
        const dx = Math.abs(object.x - hero.x);
        const dy = Math.abs(object.y - hero.y);

        const reachX = 1.61 +
          (Math.abs(object.vx ?? 0) + FLIGHT.speedX) * horizon;

        const reachY = 1.61 +
          (Math.abs(object.vy ?? 0) + FLIGHT.speedY) * horizon;

        const clasp = object.type === 'clasp' &&
          object.behavior === 'windup';

        if (!clasp && (dx > reachX || dy > reachY)) continue;
      }

      let record = cache.records[cache.count];

      if (!record) {
        record = {
          x: new Float32Array(SAMPLE_COUNT + 1),
          y: new Float32Array(SAMPLE_COUNT + 1),
          bx: new Float32Array(SAMPLE_COUNT + 1),
          by: new Float32Array(SAMPLE_COUNT + 1)
        };

        cache.records[cache.count] = record;
      }

      cache.count++;

      record.entity = object;
      record.cable = cable;
      record.radius = radius(object) + radius(hero);
      record.weight = threatWeight(object);
      record.mine = object.kind === ENTITY_KIND.HAZARD;
      record.armTime = 0;

      if (!object.armed) {
        record.armTime = Math.max(
          0, (object.warmup ?? object.armTime ?? 0) - object.age
        );
      }

      for (let i = 0; i <= SAMPLE_COUNT; i++) {
        const t = horizon * i / SAMPLE_COUNT;

        if (cable) {
          const factor = Math.min(
            36, t / Math.max(0.001, state.stepDt)
          );

          record.x[i] = object.ax +
            (object.ax - (object.pax ?? object.ax)) * factor;

          record.y[i] = object.ay +
            (object.ay - (object.pay ?? object.ay)) * factor;

          record.bx[i] = object.bx +
            (object.bx - (object.pbx ?? object.bx)) * factor;

          record.by[i] = object.by +
            (object.by - (object.pby ?? object.by)) * factor;
        } else {
          ballisticPosition(object, t, temporary);

          record.x[i] = temporary.x;
          record.y[i] = temporary.y;
        }
      }
    }
  }

  return cache;
}

function makeThreatCache() {
  return {
    records: [],
    count: 0,
    horizon: 0,
    temporary: {}
  };
}

function makeLane() {
  return {
    x: 0,
    y: 0,
    goalX: 0,
    goalY: 0,
    previousX: 0,
    previousY: 0,
    target: null,
    pickup: null,
    cue: null,
    cache: null,
    score: 0,
    danger: 0,
    clearance: Infinity,
    endX: 0,
    endY: 0,
    collision: false,
    graze: false
  };
}

function integrateVelocity(current, desired, dt) {
  const rate = Math.abs(desired) < 0.001
    ? FLIGHT.braking
    : current * desired < 0
      ? FLIGHT.reversal : FLIGHT.acceleration;

  return damp(current, desired, rate, dt);
}

export function evaluateFlightLane(
  state,
  lane,
  horizon = 0.61
) {
  const hero = state.hero;
  const bounds = state.bounds;
  const cache = lane.cache ?? buildThreatCache(
    state, horizon, makeThreatCache()
  );

  const dt = horizon / SAMPLE_COUNT;

  const inputX = lane.x ?? lane.dx ?? 0;
  const inputY = lane.y ?? lane.dy ?? 0;

  const desiredVX = inputX * FLIGHT.speedX;
  const desiredVY = inputY * FLIGHT.speedY;

  let x = hero.x;
  let y = hero.y;
  let vx = hero.vx;
  let vy = hero.vy;

  let risk = 0;
  let clearance = Infinity;
  let graze = false;
  let collision = false;

  let edgePenalty = 0;
  let tracking = 0;

  const maxX = state.boss.active && !state.boss.destroyed
    ? Math.min(bounds.heroRight, state.boss.x - 2.42)
    : bounds.heroRight;

  for (let i = 1; i <= SAMPLE_COUNT; i++) {
    const time = dt * i;

    const px = x;
    const py = y;

    const previousVX = vx;
    const previousVY = vy;

    vx = integrateVelocity(vx, desiredVX, dt);
    vy = integrateVelocity(vy, desiredVY, dt);

    x += (vx + previousVX) * 0.5 * dt;
    y += (vy + previousVY) * 0.5 * dt;

    const clampedX = clamp(x, bounds.heroLeft, maxX);
    const clampedY = clamp(y, bounds.heroBottom, bounds.heroTop);

    if (x !== clampedX) vx = 0;
    if (y !== clampedY) vy = 0;

    x = clampedX;
    y = clampedY;

    const edge = Math.min(
      x - bounds.heroLeft,
      maxX - x,
      y - bounds.heroBottom,
      bounds.heroTop - y
    );

    edgePenalty += 0.12 * (1 - smooth(0.03, 0.39, edge));

    const importance = 1.09 - i / SAMPLE_COUNT * 0.53;

    for (let j = 0; j < cache.count; j++) {
      const threat = cache.records[j];

      if (time < threat.armTime ||
        hero.invulnerable > time + 0.07) continue;

      let distanceSq;

      if (threat.cable) {
        distanceSq = pointSegmentDistanceSq(
          x, y,
          threat.x[i], threat.y[i],
          threat.bx[i], threat.by[i]
        );
      } else {
        const dx0 = px - threat.x[i - 1];
        const dy0 = py - threat.y[i - 1];
        const dx1 = x - threat.x[i];
        const dy1 = y - threat.y[i];

        distanceSq = pointSegmentDistanceSq(
          0, 0, dx0, dy0, dx1, dy1
        );
      }

      if (distanceSq > 3.61) continue;

      const gap = Math.sqrt(distanceSq) - threat.radius;
      const uncertainty = 0.027 + time * 0.071;
      const safety = gap - uncertainty;

      clearance = Math.min(clearance, gap);

      if (safety < 0) {
        collision = true;
        risk += (29 + Math.abs(safety) * 89) *
          importance * threat.weight;
      } else if (safety < 0.19) {
        risk += (1 - safety / 0.19) ** 2 *
          4.3 * importance * threat.weight;
      } else if (safety < 0.47) {
        risk += (0.47 - safety) *
          0.53 * importance * threat.weight;

        if (!threat.entity.grazed) graze = true;
      }

      if (threat.mine && gap < 0.41) {
        risk += (0.41 - gap) * 1.7;
      }
    }

    if (state.boss.active && !state.boss.destroyed) {
      const distance = Math.hypot(
        x - state.boss.x,
        y - state.boss.y
      );

      if (distance < 2.43) {
        risk += (2.43 - distance) * 15;
      }
    }

    if (lane.target && i % 2 === 0) {
      const target = lane.target;

      const futureY = target.y +
        clamp(target.vy ?? 0, -3.1, 3.1) *
          Math.min(time + 0.19, 0.51);

      const error = Math.abs(
        futureY - y - 0.31
      );

      tracking += Math.min(3.7, error) *
        (target.kind === ENTITY_KIND.BOSS_PART ? 0.21 : 0.11);
    }
  }

  const goalX = lane.goalX ?? hero.x;
  const goalY = lane.goalY ?? hero.y;

  const goalCost =
    Math.abs(x - goalX) * 0.69 +
    Math.abs(y - goalY) * 0.81;

  const change = Math.hypot(
    inputX - (lane.previousX ?? 0),
    inputY - (lane.previousY ?? 0)
  );

  const reversalCost = change * 0.123;

  let pickupReward = 0;

  if (lane.pickup) {
    const pickup = lane.pickup;

    const dx = x - (pickup.x + pickup.vx * horizon);
    const dy = y - (pickup.y + pickup.vy * horizon);

    pickupReward =
      (1 - smooth(0.41, 3.1, Math.hypot(dx, dy))) *
      (pickup.type === 'tea' && hero.hp < hero.maxHp ? 2.13 : 1.19);
  }

  const grazeReward = graze && !collision &&
    hero.hp > 1 && clearance > 0.23
      ? 0.23 : 0;

  const score =
    pickupReward + grazeReward -
    risk - edgePenalty - goalCost -
    reversalCost - tracking;

  lane.score = score;
  lane.danger = risk;
  lane.clearance = clearance;
  lane.endX = x;
  lane.endY = y;
  lane.collision = collision;
  lane.graze = graze;

  return score;
}

function desiredPosition(state, cue, target, pickup, out) {
  const hero = state.hero;
  const dog = state.dog;
  const boss = state.boss;

  const time = state.time;

  let x = -3.31 +
    Math.sin(time * 0.83 + 0.38) * 0.49 +
    Math.sin(time * 1.71) * 0.21;

  let y = Math.sin(time * 1.27) * 0.83 +
    Math.cos(time * 0.77) * 0.47;

  if (target) {
    const lead = clamp(
      (target.x - hero.muzzleX) / noteSpeed(), 0.03, 0.47
    );

    const targetY = target.y +
      clamp(target.vy ?? 0, -3.1, 3.1) * lead - 0.31;

    y = lerp(y, targetY,
      target.kind === ENTITY_KIND.BOSS_PART ? 0.92 : 0.69
    );

    if (target.behavior === 'capture') {
      const side = hero.y > target.y ? 1 : -1;
      y += side * 0.67;
    }
  }

  if (pickup && !boss.active) {
    const valuable = pickup.type === 'tea' && hero.hp < hero.maxHp;

    const weight = valuable ? 0.83 :
      cue?.favorPickups ? 0.71 : 0.43;

    x = lerp(x, Math.min(-1.37, pickup.x - 0.61), weight);
    y = lerp(y, pickup.y, weight);
  }

  if (dog.fetching) {
    x = lerp(x, -3.59, 0.81);

    y = lerp(
      y,
      -0.49 + Math.sin(dog.fetchProgress * TAU) * 0.34,
      0.63
    );
  }

  if (state.stage === 3 && !boss.active) {
    const anticipation = smooth(3.1, 4.79, state.stageElapsed);

    x = lerp(x, -2.81, anticipation * 0.81);
    y = lerp(y, -0.19, anticipation * 0.71);
  }

  if (boss.active) {
    x = -3.19 + Math.sin(time * 1.31) * 0.37;

    if (boss.destroyed) {
      x = -3.39;
      y = 0.39 + Math.sin(time * 1.19) * 0.27;
    } else if (target) {
      y = target.y - 0.31 +
        Math.sin(time * 1.73) * 0.21;
    }

    if (boss.attackCharge > 0.49) {
      y += Math.sin(time * 2.37) > 0 ? 0.49 : -0.49;
    }
  }

  out.x = clamp(
    x, state.bounds.heroLeft + 0.19,
    state.bounds.heroRight - 0.27
  );

  out.y = clamp(
    y, state.bounds.heroBottom + 0.17,
    state.bounds.heroTop - 0.17
  );

  return out;
}

function incomingDamage(state, part) {
  let damage = 0;

  for (const shot of state.friendly) {
    if (shot.targetId !== part.id ||
      shot.x > part.x + 0.19) continue;

    damage += shot.damage ?? 1;
  }

  return damage;
}

function shouldPick(state, cue, target) {
  const hero = state.hero;
  const boss = state.boss;

  if (hero.dead || state.defeat || state.victory) return false;
  if (state.special.active && !state.special.released) return false;

  if (boss.active) {
    if (boss.destroyed) return false;

    if (boss.approachProgress < 0.42) return false;

    if (!target) return true;

    if (!target.vulnerable) {
      return Math.sin(state.time * 9.7) > -0.17;
    }

    // Count notes still in flight before committing the last cadence.
    // The pilot can delay a pluck but cannot alter the damage it does.
    if (target.id === 'core' && state.mode === 'director') {
      const time = state.directorTime;
      const pending = incomingDamage(state, target);
      const remaining = Math.max(0, target.hp - pending);

      const damage = number(
        NOTES.damage, NOTES.baseDamage,
        NOTES.primary?.damage, 1
      );

      const power = (hero.capo > 0 ? 2 : 1) *
        (hero.winding > 0 ? 1.47 : 1);

      const dps = damage / noteInterval() * power;

      const estimatedSeconds = remaining /
        Math.max(0.1, dps);

      const travel = Math.max(
        0, target.x - hero.muzzleX
      ) / noteSpeed();

      const desiredImpact = 58.48;

      if (time < 57.83 &&
        remaining <= Math.max(damage * 2.5, target.maxHp * 0.23) &&
        time + estimatedSeconds + travel < desiredImpact - 0.09) {
        return false;
      }
    }

    return true;
  }

  if (state.phase !== 'stage' && !cue?.combat) return false;

  if (state.dog.fetching &&
    state.dog.fetchProgress < 0.49) {
    const actual = selectTarget(state, {
      x: hero.muzzleX,
      y: hero.muzzleY
    }, FLIGHT.forward);

    if (actual && (
      actual.id === state.dog.targetId ||
      actual.tetherId === state.dog.targetId
    )) return false;
  }

  if (state.stage === 3 && !state.specialTriggered &&
    hero.specialReady &&
    state.stageElapsed >= 3.67 &&
    state.stageElapsed <= 5.21) {
    return false;
  }

  return cue?.fire !== false ||
    state.enemies.length > 0 ||
    state.hazards.length > 0;
}

function shouldRest(state, cue) {
  const hero = state.hero;

  if (state.special.active ||
    !hero.specialReady ||
    hero.specialCooldown > 0 ||
    state.specialTriggered ||
    state.boss.active) return false;

  if (state.stage !== 3) return false;

  const elapsed = state.stageElapsed;
  const crowd = state.enemies.length;

  if (elapsed >= 5.41 && crowd > 0) return true;

  if (elapsed < 4.19) return false;

  if (cue?.special && crowd >= 5) return true;

  return elapsed >= 4.91 && crowd >= 8;
}

export function createPilot(config = {}) {
  const cache = makeThreatCache();
  const goal = { x: -3.3, y: 0 };

  const lanes = Array.from(
    { length: DIRECTIONS.length + 4 },
    makeLane
  );

  const command = makeCommand();
  const idle = makeCommand();

  const plan = {
    seed: config.seed ?? GAME.directorSeed,
    targetId: null,
    pickupId: null,
    goalX: -3.3,
    goalY: 0,
    x: 0,
    y: 0,
    score: 0,
    danger: 0,
    clearance: Infinity,
    horizon: 0.61,
    nextDecision: 0,
    decisions: 0,
    safeLanes: 0,
    firing: false,
    special: false,
    epoch: -1,
    stage: 0,
    phase: '',
    time: 0
  };

  let decisionTimer = 0;
  let previousFire = false;
  let previousSpecial = false;
  let previousTime = -1;

  function reset(seed = GAME.directorSeed) {
    plan.seed = seed >>> 0;
    plan.targetId = null;
    plan.pickupId = null;
    plan.goalX = -3.3;
    plan.goalY = 0;
    plan.x = plan.y = 0;
    plan.score = plan.danger = 0;
    plan.clearance = Infinity;
    plan.horizon = 0.61;
    plan.nextDecision = 0;
    plan.decisions = 0;
    plan.safeLanes = 0;
    plan.firing = false;
    plan.special = false;
    plan.epoch = -1;
    plan.stage = 0;
    plan.phase = '';
    plan.time = 0;

    decisionTimer = 0;
    previousFire = false;
    previousSpecial = false;
    previousTime = -1;

    copyCommand(command, idle);

    return api;
  }

  function chooseLane(state, cue, target, pickup) {
    const hero = state.hero;

    const horizon = state.boss.active
      ? 0.57 : state.stage === 3 ? 0.53 : 0.63;

    buildThreatCache(state, horizon, cache);
    desiredPosition(state, cue, target, pickup, goal);

    let best = null;
    let bestScore = -Infinity;
    let safeLanes = 0;

    const idealX = (goal.x - hero.x) /
      Math.max(0.1, FLIGHT.speedX * horizon * 0.73);

    const idealY = (goal.y - hero.y) /
      Math.max(0.1, FLIGHT.speedY * horizon * 0.73);

    for (let i = 0; i < lanes.length; i++) {
      const lane = lanes[i];

      if (i < DIRECTIONS.length) {
        lane.x = DIRECTIONS[i][0];
        lane.y = DIRECTIONS[i][1];
      } else {
        switch (i - DIRECTIONS.length) {
          case 0:
            normalizeCommand(idealX, idealY, lane);
            break;

          case 1:
            normalizeCommand(idealX * 0.43, idealY * 1.69, lane);
            break;

          case 2:
            normalizeCommand(plan.x, plan.y, lane);
            break;

          default:
            normalizeCommand(
              idealX * 0.81 - hero.vx / FLIGHT.speedX * 0.19,
              idealY * 0.81 - hero.vy / FLIGHT.speedY * 0.19,
              lane
            );
        }
      }

      lane.goalX = goal.x;
      lane.goalY = goal.y;
      lane.previousX = plan.x;
      lane.previousY = plan.y;
      lane.target = target;
      lane.pickup = pickup;
      lane.cue = cue;
      lane.cache = cache;

      const score = evaluateFlightLane(state, lane, horizon);

      if (!lane.collision) safeLanes++;

      const tie = hash32(
        plan.seed ^ Math.imul(i + 1, 73) ^ state.tick
      ) / 4294967296 * 0.00001;

      if (score + tie > bestScore) {
        best = lane;
        bestScore = score + tie;
      }
    }

    if (!best) return;

    plan.goalX = goal.x;
    plan.goalY = goal.y;
    plan.targetId = target?.id ?? null;
    plan.pickupId = pickup?.id ?? null;
    plan.horizon = horizon;
    plan.x = best.x;
    plan.y = best.y;
    plan.danger = best.danger;
    plan.score = best.score;
    plan.clearance = best.clearance;
    plan.safeLanes = safeLanes;
    plan.decisions++;

    decisionTimer = best.clearance < 0.39
      ? 1 / 36
      : cache.count > 9 ? 1 / 27 : 1 / 21;

    decisionTimer *= config.decisionScale ?? 1;

    plan.nextDecision = state.time + decisionTimer;
  }

  function decide(
    state,
    cue = state.cue ?? {},
    dt = GAME.fixedStep,
    outCommand = command
  ) {
    if (cue?.cue) cue = cue.cue;

    if (state.epoch !== plan.epoch ||
      state.time < previousTime - 0.001) {
      reset(state.seed ?? plan.seed);
      plan.epoch = state.epoch;
    }

    previousTime = state.time;

    copyCommand(outCommand, idle);

    const active = (
      state.phase === 'stage' ||
      state.phase === 'boss' ||
      state.phase === 'bossApproach' ||
      cue?.combat
    ) && !state.hero.dead && !state.defeat;

    if (!active) {
      previousFire = false;
      previousSpecial = false;
      decisionTimer = 0;

      plan.firing = false;
      plan.special = false;
      plan.phase = state.phase;

      return outCommand;
    }

    const changed = state.stage !== plan.stage ||
      state.phase !== plan.phase;

    const target = choosePriorityTarget(state, cue);
    const pickup = choosePickup(state, cue);

    decisionTimer -= Math.max(0, dt);

    if (decisionTimer <= EPSILON || changed ||
      (target?.id ?? null) !== plan.targetId &&
        decisionTimer < 0.023) {
      chooseLane(state, cue, target, pickup);
    }

    const fire = shouldPick(state, cue, target);
    const special = shouldRest(state, cue);

    outCommand.x = plan.x;
    outCommand.y = plan.y;
    outCommand.fire = fire;
    outCommand.firePressed = fire && !previousFire;
    outCommand.fireReleased = !fire && previousFire;
    outCommand.special = special && !previousSpecial;
    outCommand.specialHeld = special;
    outCommand.specialReleased = !special && previousSpecial;
    outCommand.active = true;

    previousFire = fire;
    previousSpecial = special;

    plan.firing = fire;
    plan.special = special;
    plan.stage = state.stage;
    plan.phase = state.phase;
    plan.time = state.time;

    return outCommand;
  }

  function inspectPlan() {
    return {
      ...plan,
      threats: cache.count,
      lanes: lanes.map(lane => ({
        x: lane.x,
        y: lane.y,
        score: lane.score,
        clearance: lane.clearance,
        danger: lane.danger,
        collision: lane.collision,
        endX: lane.endX,
        endY: lane.endY
      }))
    };
  }

  const api = { reset, decide, inspectPlan };

  reset(plan.seed);

  return api;
}

// Offline, renderer-free rehearsal. This operates on an independent game,
// never by modifying the state of the currently running demonstration.
export function rehearsePilot(gameFactory, options = {}) {
  if (typeof gameFactory !== 'function') {
    throw new TypeError('rehearsePilot requires a game factory.');
  }

  const seed = options.seed ?? GAME.directorSeed;

  const game = gameFactory({
    ...options.game,
    mode: 'director',
    seed
  });

  const pilot = createPilot({
    ...options.pilot,
    seed
  });

  const command = makeCommand();

  const fixedStep = options.fixedStep ?? GAME.fixedStep;
  const duration = options.duration ?? LOOP_SECONDS;
  const frameDelta = 1 / (options.fps ?? 60);

  let elapsed = 0;
  let accumulator = 0;
  let maximumEnemies = 0;
  let minimumHp = game.state.hero.hp;

  const result = {
    seed,
    duration,
    steps: 0,
    kills: 0,
    score: 0,
    damageTaken: 0,
    grazes: 0,
    minimumHp,
    maximumEnemies,
    bossDestroyed: false,
    specialTime: null,
    fetchTime: null,
    bossTime: null,
    bossDestructionTime: null,
    events: [],
    samples: []
  };

  let nextSample = 0;

  function eventVisitor(event) {
    const t = event.presentationTime ?? elapsed;

    if (event.type === EVENT.SPECIAL_START) result.specialTime = t;
    if (event.type === EVENT.FETCH_START) result.fetchTime = t;
    if (event.type === EVENT.BOSS_START) result.bossTime = t;

    if (event.type === EVENT.BOSS_DESTROYED) {
      result.bossDestroyed = true;
      result.bossDestructionTime = t;
    }

    if (options.events) result.events.push(event);

    options.onEvent?.(event);
  }

  try {
    while (elapsed < duration - EPSILON) {
      const delta = Math.min(frameDelta, duration - elapsed);

      elapsed += delta;

      const time = Math.min(
        LOOP_SECONDS - 0.000001,
        elapsed
      );

      const cue = findCue(time);
      const scale = Math.max(0.025, getTimeScale(time));

      accumulator += delta * scale;

      while (accumulator + EPSILON >= fixedStep) {
        pilot.decide(game.state, cue, fixedStep, command);

        game.step(command, fixedStep, {
          directorTime: time,
          presentationTime: time,
          cue,
          timeScale: scale
        });

        accumulator -= fixedStep;
        result.steps++;

        maximumEnemies = Math.max(
          maximumEnemies, game.state.enemies.length
        );

        minimumHp = Math.min(minimumHp, game.state.hero.hp);

        game.drainEvents(eventVisitor);
      }

      if (options.samples && elapsed >= nextSample) {
        result.samples.push({
          time: elapsed,
          ...game.getStatus(),
          plan: pilot.inspectPlan()
        });

        nextSample += options.sampleInterval ?? 0.25;
      }
    }

    const stats = game.state.stats;

    result.kills = stats.kills;
    result.score = game.state.score;
    result.damageTaken = stats.damageTaken;
    result.grazes = stats.grazes;
    result.minimumHp = minimumHp;
    result.maximumEnemies = maximumEnemies;
    result.stats = { ...stats };
    result.finalStatus = game.getStatus();

    return result;
  } finally {
    game.dispose();
  }
}