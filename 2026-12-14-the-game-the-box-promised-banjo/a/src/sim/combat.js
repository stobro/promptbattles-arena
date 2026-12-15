import {
  TAU, DEG, clamp, saturate, lerp, smooth, smoother,
  damp, dampAngle, pulse, hash32
} from '../core/math.js';

import {
  GAME, FLIGHT, PLAYFIELD, HERO, NOTES,
  ENEMY, PICKUPS, SPECIAL, BOSS, SCORING
} from '../data/game.js';

import {
  ENTITY_KIND, EVENT,
  spawnEntity, removeEntity, resolveHandle
} from './entities.js';

import {
  clampToFlightBounds, pointSegmentDistanceSq
} from './collisions.js';

const EPSILON = 1e-7;

const ROLL = [
  4, 1, 2, 0, 4, 2, 1, 3,
  4, 0, 2, 1, 3, 2, 4, 0
];

const OPEN_NOTES = [62, 59, 55, 50, 67];

const DEFAULT_SHOT_COLORS = [
  0xffdf86,
  0xffb952,
  0x92ecff,
  0xff8f4e,
  0xfff0b4
];

function number(...values) {
  for (const value of values) {
    if (Number.isFinite(value)) return value;
  }

  return 0;
}

function noteFamily(string) {
  const table = NOTES.strings ??
    NOTES.families ?? NOTES.voices ??
    (Array.isArray(NOTES) ? NOTES : null);

  return table?.[string] ?? {};
}

function pickupKey(value) {
  const key = String(
    value?.key ?? value?.type ?? value?.id ?? value ?? ''
  ).toLowerCase().replace(/[^a-z]/g, '');

  if (key.includes('tea') || key.includes('repair') ||
    key.includes('heal')) return 'tea';

  if (key.includes('capo') || key.includes('rapid') ||
    key.includes('speed')) return 'capo';

  return 'winding';
}

function pickupData(type) {
  if (Array.isArray(PICKUPS)) {
    return PICKUPS.find(item =>
      pickupKey(item) === type
    ) ?? {};
  }

  return PICKUPS[type] ??
    PICKUPS[type.toUpperCase()] ??
    PICKUPS.types?.[type] ?? {};
}

function validTarget(object) {
  return Boolean(
    object && object.active !== false &&
    !object.dead && !object.destroyed &&
    object.delay <= 0 &&
    object.visible !== false &&
    object.targetable !== false &&
    object.hp > 0
  );
}

function entityHandle(entity) {
  if (!entity) return null;

  if (entity.handle) return entity.handle;

  return {
    kind: entity.kind,
    id: entity.id,
    index: entity.index,
    generation: entity.generation
  };
}

function baseInterval() {
  return Math.max(0.025, number(
    NOTES.fireInterval,
    NOTES.interval,
    NOTES.cooldown,
    NOTES.shotInterval,
    1 / Math.max(1, number(
      NOTES.fireRate, NOTES.rate, NOTES.shotsPerSecond, 10
    ))
  ));
}

function baseDamage(family = {}) {
  return Math.max(0.01, number(
    family.damage, NOTES.damage,
    NOTES.baseDamage, NOTES.primary?.damage, 1
  ));
}

function addCharge(state, amount) {
  const hero = state.hero;

  if (!(amount > 0) || state.special.active) return;

  const wasReady = hero.charge >= hero.maxCharge;

  hero.charge = clamp(
    hero.charge + amount, 0, hero.maxCharge
  );

  hero.specialCharge = hero.charge;
  hero.specialReady = hero.charge >= hero.maxCharge;

  state.special.charge = hero.charge;
  state.special.ready = hero.specialReady;

  if (!wasReady && hero.specialReady) {
    state.emit(EVENT.SPECIAL_READY, {
      x: hero.x,
      y: hero.y,
      charge: hero.charge,
      name: 'THE LONG REST'
    });
  }
}

function giveScore(state, base, reason, source, multiplier = true) {
  const factor = multiplier ? state.comboMultiplier : 1;
  const amount = Math.max(0, Math.round(base * factor));

  state.score += amount;
  state.stats.score = state.score;

  state.emit(EVENT.SCORE, {
    amount,
    score: state.score,
    base,
    multiplier: factor,
    combo: state.combo,
    reason,
    x: source?.x ?? state.hero.x,
    y: source?.y ?? state.hero.y,
    z: source?.z ?? 0,
    entityId: source?.id
  });

  return amount;
}

function registerKill(state, entity, source) {
  const previous = state.combo;
  const expiry = number(
    SCORING.comboWindow, SCORING.comboDuration,
    SCORING.comboTimeout, SCORING.comboExpiry, 2.11
  );

  state.combo = state.comboTime > 0 ? state.combo + 1 : 1;
  state.comboTime = expiry;
  state.comboTimer = expiry;
  state.lastKillTime = state.time;

  const step = Math.max(1, number(
    SCORING.comboStep, SCORING.killsPerMultiplier, 4
  ));

  const maximum = number(
    SCORING.maxMultiplier, SCORING.comboMax, 8
  );

  state.comboMultiplier = Math.min(
    maximum, 1 + Math.floor((state.combo - 1) / step)
  );

  state.bestCombo = Math.max(state.bestCombo, state.combo);
  state.stats.maxCombo = Math.max(state.stats.maxCombo, state.combo);

  if (previous !== state.combo) {
    state.emit(EVENT.COMBO, {
      combo: state.combo,
      multiplier: state.comboMultiplier,
      x: entity.x,
      y: entity.y
    });
  }

  const points = number(
    entity.score,
    entity.kind === ENTITY_KIND.HAZARD ? 65 : 100
  );

  giveScore(
    state,
    points,
    source?.kind === ENTITY_KIND.DOG ? 'fetch' :
      source?.type === 'longRest' ? 'longRest' : 'enemy',
    entity
  );

  const charge = number(
    SPECIAL.chargePerKill,
    SPECIAL.killCharge,
    SPECIAL.onKill,
    state.hero.maxCharge * 0.052
  );

  addCharge(state, charge);

  if (source?.kind === ENTITY_KIND.DOG) {
    state.stats.dogHits++;
  }
}

function endCombo(state) {
  if (state.combo > 1) {
    state.emit(EVENT.COMBO_END, {
      combo: state.combo,
      multiplier: state.comboMultiplier,
      score: state.score
    });
  }

  state.combo = 0;
  state.comboTime = 0;
  state.comboTimer = 0;
  state.comboMultiplier = 1;
}

export function updateFlight(state, command = {}, dt) {
  const hero = state.hero;

  if (!hero.active || hero.dead) return;

  hero.age += dt;

  let x = clamp(command.x ?? 0, -1, 1);
  let y = clamp(command.y ?? 0, -1, 1);

  const length = Math.hypot(x, y);

  if (length > 1) {
    x /= length;
    y /= length;
  }

  hero.steeringX = x;
  hero.steeringY = y;

  const vx = x * FLIGHT.speedX;
  const vy = y * FLIGHT.speedY;

  function response(current, desired) {
    if (Math.abs(desired) < 0.001) return FLIGHT.braking;
    if (current * desired < 0) return FLIGHT.reversal;
    return FLIGHT.acceleration;
  }

  const previousVX = hero.vx;
  const previousVY = hero.vy;

  hero.vx = damp(hero.vx, vx, response(hero.vx, vx), dt);
  hero.vy = damp(hero.vy, vy, response(hero.vy, vy), dt);

  const bounds = state.bounds;
  const softness = Math.max(0.001, FLIGHT.edgeSoftness ?? 0.18);

  const edgeX = hero.vx < 0
    ? hero.x - bounds.heroLeft
    : bounds.heroRight - hero.x;

  const edgeY = hero.vy < 0
    ? hero.y - bounds.heroBottom
    : bounds.heroTop - hero.y;

  const limitX = lerp(0.31, 1, smooth(0, softness, edgeX));
  const limitY = lerp(0.31, 1, smooth(0, softness, edgeY));

  hero.x += hero.vx * dt * limitX;
  hero.y += hero.vy * dt * limitY;

  if (state.boss.active && !state.boss.destroyed &&
    state.boss.approachProgress > 0.71) {
    const barrier = state.boss.x - 2.33;

    if (hero.x > barrier) {
      hero.x = Math.max(bounds.heroLeft, barrier);
      hero.vx = Math.min(hero.vx, 0);
    }
  }

  clampToFlightBounds(hero, bounds);

  hero.ax = (hero.vx - previousVX) / Math.max(dt, EPSILON);
  hero.ay = (hero.vy - previousVY) / Math.max(dt, EPSILON);

  const maxBank = FLIGHT.maxBank ?? 18 * DEG;
  const maxPitch = FLIGHT.maxPitch ?? 9 * DEG;

  const bank = clamp(
    -hero.vy / FLIGHT.speedY * maxBank -
      hero.ay * 0.00081,
    -maxBank, maxBank
  );

  const pitch = clamp(
    hero.vy / FLIGHT.speedY * maxPitch +
      hero.ax * 0.00061,
    -maxPitch, maxPitch
  );

  hero.bank = damp(
    hero.bank, bank, FLIGHT.bankResponse ?? 8.5, dt
  );

  hero.pitch = damp(
    hero.pitch, pitch, FLIGHT.pitchResponse ?? 10, dt
  );

  hero.speed = Math.hypot(hero.vx, hero.vy);
  hero.thrust = saturate(hero.speed / FLIGHT.speedX);

  hero.hover = Math.sin(
    state.time * TAU * (FLIGHT.hoverFrequency ?? 1.24)
  ) * (FLIGHT.hoverAmplitude ?? 0.041);

  hero.recoil = damp(
    hero.recoil, 0, FLIGHT.recoilResponse ?? 19, dt
  );

  hero.impact = damp(hero.impact, 0, 12.3, dt);
  hero.hitFlash = Math.max(0, hero.hitFlash - dt * 5.7);
  hero.picking = Math.max(0, hero.picking - dt * 10);

  hero.invulnerable = Math.max(0, hero.invulnerable - dt);
  hero.invulnerability = hero.invulnerable;
  hero.invulnerableTime = hero.invulnerable;

  hero.muzzleX = hero.x + number(
    HERO.muzzleX, HERO.muzzleOffset?.x,
    HERO.muzzleOffset?.[0], 0.59
  );

  hero.muzzleY = hero.y + number(
    HERO.muzzleY, HERO.muzzleOffset?.y,
    HERO.muzzleOffset?.[1], 0.31
  ) + hero.pitch * 0.34;

  hero.state = 'flight';
  hero.behavior = 'flight';
}

export function selectTarget(
  state,
  origin = state.hero,
  direction = FLIGHT.forward
) {
  const x = origin.x ?? state.hero.x;
  const y = origin.y ?? state.hero.y;

  const dx = direction?.x ?? 1;
  const dy = direction?.y ?? 0;

  const length = Math.max(EPSILON, Math.hypot(dx, dy));

  const forwardX = dx / length;
  const forwardY = dy / length;

  const range = number(
    NOTES.targetRange, NOTES.assistRange,
    NOTES.aimRange, 13.7
  );

  let cone = number(
    NOTES.aimCone, NOTES.assistAngle,
    NOTES.targetCone, NOTES.aimAssistAngle, 34 * DEG
  );

  if (cone > Math.PI) cone *= DEG;

  cone = clamp(cone, 0.17, 1.24);

  const tangent = Math.tan(cone);
  const allowance = number(
    NOTES.aimPadding, NOTES.assistPadding, 0.36
  );

  let best = null;
  let bestValue = Infinity;

  function consider(target, bias = 0) {
    if (!validTarget(target)) return;

    const tx = target.x - x;
    const ty = target.y - y;

    const along = tx * forwardX + ty * forwardY;
    const across = Math.abs(tx * forwardY - ty * forwardX);

    if (along < -0.11 || along > range) return;

    const width = allowance +
      (target.hitRadius ?? target.radius ?? 0.2) +
      Math.max(0, along) * tangent;

    if (across > width) return;

    const angular = across /
      Math.max(0.4, along + allowance);

    let value =
      angular * 3.61 +
      along * 0.146 +
      across * 0.43 +
      bias;

    if (target.id === state.hero.targetId) value -= 0.23;
    if (target.type === 'clasp' && target.behavior === 'capture') value -= 0.63;
    if (target.telegraph > 0.67) value -= 0.26;

    if (target.type === 'ledger' && target.shieldActive) {
      value += 0.19;
    }

    if (value < bestValue ||
      (Math.abs(value - bestValue) < EPSILON &&
        String(target.id) < String(best?.id))) {
      best = target;
      bestValue = value;
    }
  }

  const boss = state.boss;

  if (boss.active && !boss.destroyed) {
    for (const part of boss.parts) {
      if (part.vulnerable) consider(part, -1.27);
    }
  }

  for (const enemy of state.enemies) {
    if (enemy.x > state.bounds.right + 0.38) continue;
    consider(enemy);
  }

  for (const hazard of state.hazards) {
    if (!hazard.armed) continue;
    consider(hazard, 0.21);
  }

  if (!best && boss.active && !boss.destroyed &&
    boss.approachProgress > 0.51) {
    for (const part of boss.parts) consider(part, 0.73);
  }

  return best;
}

function shotAim(origin, target, speed, maxAngle) {
  if (!target) return 0;

  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const distance = Math.hypot(dx, dy);

  const lead = clamp(distance / speed, 0, 0.59);

  const x = dx + (target.vx ?? 0) * lead * 0.73;
  const y = dy + (target.vy ?? 0) * lead * 0.73;

  return clamp(
    Math.atan2(y, Math.max(0.21, x)),
    -maxAngle, maxAngle
  );
}

function makeNote(state, string, target, options = {}) {
  const hero = state.hero;
  const family = noteFamily(string);

  const speed = Math.max(5, number(
    family.speed, NOTES.speed,
    NOTES.projectileSpeed, NOTES.noteSpeed, 17.3
  ));

  const radius = Math.max(0.021, number(
    family.radius, NOTES.radius,
    NOTES.hitRadius, NOTES.projectileRadius, 0.079
  ));

  const origin = {
    x: hero.muzzleX,
    y: hero.muzzleY + (options.offsetY ?? 0)
  };

  const angle = shotAim(
    origin, target, speed, 1.13
  ) + (options.angleOffset ?? 0);

  const note = number(
    family.midi, family.note,
    NOTES.tuning?.[string],
    OPEN_NOTES[string]
  );

  const color = family.color ??
    NOTES.colors?.[string] ??
    DEFAULT_SHOT_COLORS[string];

  const damage = baseDamage(family) *
    (options.damageScale ?? 1);

  const shot = spawnEntity(state, ENTITY_KIND.FRIENDLY, {
    type: options.harmony ? 'harmony' : 'note',
    string,
    stringIndex: string,
    note,
    midi: note,
    color,

    x: origin.x,
    y: origin.y,
    z: 0.18,

    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,

    angle,
    speed,
    radius: options.harmony ? radius * 0.87 : radius,
    hitRadius: options.harmony ? radius * 0.87 : radius,

    damage,
    life: number(
      family.life, NOTES.life,
      NOTES.lifetime, NOTES.projectileLife, 1.39
    ),

    owner: { kind: ENTITY_KIND.HERO, id: hero.id },
    target: entityHandle(target),
    targetId: target?.id ?? null,

    homing: number(
      family.homing, NOTES.homing,
      NOTES.steering, NOTES.turnRate, 3.71
    ),

    homingTime: number(
      NOTES.homingTime, NOTES.assistDuration, 0.51
    ),

    pierce: Math.max(0, number(
      family.pierce, NOTES.pierce, 0
    )),

    harmony: Boolean(options.harmony),
    velocity: options.harmony ? 0.59 : 1,
    style: options.harmony ? 'harmony' : 'note',

    lastHitId: null,
    lastHitTick: -100
  });

  if (!shot) return null;

  state.stats.notes++;

  state.emit(EVENT.SHOT, {
    id: shot.id,
    entityId: shot.id,
    string,
    stringIndex: string,
    note,
    midi: note,
    x: shot.x,
    y: shot.y,
    z: shot.z,
    vx: shot.vx,
    vy: shot.vy,
    speed,
    angle,
    color,
    velocity: shot.velocity,
    damage,
    harmony: shot.harmony,
    style: shot.style,
    targetId: shot.targetId,
    combo: state.combo,
    shotIndex: hero.shotIndex
  });

  return shot;
}

export function fireNote(state, string = 0, target = null) {
  const hero = state.hero;

  if (!hero.active || hero.dead) return null;

  string = ((Math.floor(string) % 5) + 5) % 5;

  const shot = makeNote(state, string, target);

  if (!shot) return null;

  hero.lastShotTime = state.time;
  hero.lastString = string;
  hero.lastNote = shot.note;
  hero.shotIndex++;
  hero.picking = 1;

  hero.recoil = clamp(
    hero.recoil + (FLIGHT.recoilImpulse ?? 0.034) * 8.7,
    0, 1
  );

  hero.aimAngle = shot.angle;
  hero.aimX = Math.cos(shot.angle);
  hero.aimY = Math.sin(shot.angle);

  hero.targetId = target?.id ?? null;
  hero.targetX = target?.x ?? hero.x + 7;
  hero.targetY = target?.y ?? hero.muzzleY;

  state.stats.shots++;

  state.emit(EVENT.PLUCK, {
    id: shot.id,
    string,
    note: shot.note,
    velocity: 1,
    fret: (hero.shotIndex * 3 + string) % 13,
    x: shot.x,
    y: shot.y,
    z: shot.z
  });

  if (hero.winding > 0) {
    const data = pickupData('winding');

    const strength = number(
      data.damageScale, data.harmonyDamage,
      NOTES.harmonyDamageScale, 0.57
    );

    const harmonyString = (string + 2) % 5;

    makeNote(state, harmonyString, target, {
      harmony: true,
      offsetY: 0.051,
      angleOffset: 0.065,
      damageScale: strength
    });

    if (data.shots === 3 || data.extraShots === 2) {
      makeNote(state, (string + 3) % 5, target, {
        harmony: true,
        offsetY: -0.051,
        angleOffset: -0.065,
        damageScale: strength
      });
    }
  }

  return shot;
}

export function updateWeapons(state, command = {}, dt) {
  const hero = state.hero;

  if (!hero.active || hero.dead) return;

  const oldWinding = hero.winding;
  const oldCapo = hero.capo;

  hero.winding = Math.max(0, hero.winding - dt);
  hero.capo = Math.max(0, hero.capo - dt);

  hero.harmonyTime = hero.winding;
  hero.rapidTime = hero.capo;

  if (oldWinding > 0 && hero.winding === 0) {
    state.emit(EVENT.PICKUP_EXPIRED, { pickupType: 'winding' });
  }

  if (oldCapo > 0 && hero.capo === 0) {
    state.emit(EVENT.PICKUP_EXPIRED, { pickupType: 'capo' });
  }

  hero.fireCooldown = Math.max(-dt, hero.fireCooldown - dt);
  hero.fireTimer = hero.fireCooldown;
  hero.fireHeld = Boolean(command.fire || command.firePressed);

  hero.specialCooldown = Math.max(0, hero.specialCooldown - dt);

  if (command.special) activateSpecial(state);

  if (!hero.fireHeld ||
    (state.special.active && !state.special.released)) {
    hero.fireCooldown = Math.max(0, hero.fireCooldown);

    if (state.time - hero.lastShotTime > 0.26) {
      hero.aimAngle = dampAngle(hero.aimAngle, 0, 5.1, dt);
      hero.aimX = Math.cos(hero.aimAngle);
      hero.aimY = Math.sin(hero.aimAngle);
    }

    return;
  }

  const capoData = pickupData('capo');

  const rate = hero.capo > 0
    ? number(capoData.rateMultiplier, capoData.multiplier, 2)
    : 1;

  const interval = baseInterval() / Math.max(1, rate);

  if (hero.fireCooldown <= 0) {
    const origin = { x: hero.muzzleX, y: hero.muzzleY };

    const target = selectTarget(state, origin, FLIGHT.forward);

    const roll = NOTES.roll ?? NOTES.pattern ?? ROLL;

    const chosen = roll[hero.shotIndex % roll.length] ??
      ROLL[hero.shotIndex % ROLL.length];

    const string = typeof chosen === 'number'
      ? chosen : chosen.string ?? chosen.index ?? 0;

    if (fireNote(state, string, target)) {
      hero.fireCooldown += interval;
    } else {
      hero.fireCooldown = interval;
    }

    hero.fireTimer = hero.fireCooldown;
  }
}

function moveFriendly(state, shot, dt) {
  if (shot.age < shot.homingTime && shot.target) {
    const target = resolveHandle(state, shot.target);

    if (validTarget(target) &&
      target.x >= shot.x - 0.06) {
      const angle = Math.atan2(
        target.y - shot.y,
        Math.max(0.031, target.x - shot.x)
      );

      const difference = Math.atan2(
        Math.sin(angle - shot.angle),
        Math.cos(angle - shot.angle)
      );

      const maximum = Math.max(0, shot.homing) * dt;

      shot.angle += clamp(difference, -maximum, maximum);

      shot.vx = Math.cos(shot.angle) * shot.speed;
      shot.vy = Math.sin(shot.angle) * shot.speed;
    }
  }

  shot.x += shot.vx * dt;
  shot.y += shot.vy * dt;
}

function moveHostile(state, shot, dt) {
  let changed = false;

  if (shot.curve) {
    shot.angle += shot.curve * dt;
    changed = true;
  }

  if (shot.turnRate && shot.age < shot.homingTime) {
    const angle = Math.atan2(
      state.hero.y - shot.y,
      state.hero.x - shot.x
    );

    const difference = Math.atan2(
      Math.sin(angle - shot.angle),
      Math.cos(angle - shot.angle)
    );

    shot.angle += clamp(
      difference, -shot.turnRate * dt, shot.turnRate * dt
    );

    changed = true;
  }

  if (shot.speedGrowth) {
    shot.speed += shot.speedGrowth * dt;
    changed = true;
  }

  if (changed) {
    shot.vx = Math.cos(shot.angle) * shot.speed;
    shot.vy = Math.sin(shot.angle) * shot.speed;
  }

  shot.x += shot.vx * dt;
  shot.y += shot.vy * dt;
}

function updateShotList(state, list, friendly, dt) {
  const bounds = state.bounds;

  for (let i = list.length - 1; i >= 0; i--) {
    const shot = list[i];

    if (shot.delay > 0) {
      shot.delay = Math.max(0, shot.delay - dt);
      continue;
    }

    shot.age += dt;

    if (friendly) moveFriendly(state, shot, dt);
    else moveHostile(state, shot, dt);

    shot.ttl = shot.life - shot.age;

    const outside =
      shot.x < bounds.left - 2.47 ||
      shot.x > bounds.right + 3.41 ||
      shot.y < bounds.bottom - 2.17 ||
      shot.y > bounds.top + 2.17;

    if (outside || shot.ttl <= 0) {
      removeEntity(state, shot);
    }
  }
}

function burstMine(state, mine, source) {
  if (!mine.active || mine.destroyed) return;

  mine.destroyed = true;
  mine.dead = true;

  const hostile = !source ||
    source.kind === ENTITY_KIND.HERO;

  state.emit(EVENT.EXPLOSION, {
    id: mine.id,
    entityId: mine.id,
    enemyType: 'mine',
    style: 'mine',
    x: mine.x,
    y: mine.y,
    z: mine.z,
    strength: 0.61,
    hostile
  });

  if (hostile) {
    const distance = Math.hypot(
      state.hero.x - mine.x,
      state.hero.y - mine.y
    );

    if (distance < 0.71) {
      applyDamage(state, state.hero, mine.damage, mine);
    }

    for (let i = 0; i < 6; i++) {
      const angle = i / 6 * TAU + mine.phaseOffset;

      const shot = spawnEntity(state, ENTITY_KIND.HOSTILE, {
        type: 'mineFragment',
        x: mine.x,
        y: mine.y,
        z: mine.z,

        angle,
        speed: 2.83,
        vx: Math.cos(angle) * 2.83,
        vy: Math.sin(angle) * 2.83,

        radius: 0.061,
        hitRadius: 0.061,
        damage: 1,
        life: 2.13,
        color: 0xff6841,
        style: 'mine',
        owner: mine.handle,
        sourceId: mine.id
      });

      if (shot) {
        state.emit(EVENT.ENEMY_FIRE, {
          id: shot.id,
          ownerId: mine.id,
          enemyType: 'mine',
          projectileType: shot.type,
          x: shot.x,
          y: shot.y,
          vx: shot.vx,
          vy: shot.vy,
          color: shot.color
        });
      }
    }
  } else {
    registerKill(state, mine, source);
  }

  removeEntity(state, mine);
}

function updateHazards(state, dt) {
  const bounds = state.bounds;

  for (let i = state.hazards.length - 1; i >= 0; i--) {
    const mine = state.hazards[i];

    mine.age += dt;
    mine.spin += dt * 2.13;

    mine.vy = damp(mine.vy,
      Math.sin(mine.age * 2.13 + mine.phaseOffset) * 0.31,
      2.47, dt
    );

    mine.vx = damp(mine.vx, -1.21, 1.17, dt);

    mine.x += mine.vx * dt;
    mine.y += mine.vy * dt;

    if (!mine.armed && mine.age >= mine.armTime) {
      mine.armed = true;

      state.emit(EVENT.MINE_ARMED, {
        id: mine.id,
        x: mine.x,
        y: mine.y,
        z: mine.z
      });
    }

    const distance = Math.hypot(
      state.hero.x - mine.x,
      state.hero.y - mine.y
    );

    if (mine.armed && distance < mine.proximity &&
      !mine.triggered) {
      mine.triggered = true;
      mine.triggerTime = mine.age + 0.27;
    }

    mine.charge = mine.triggered
      ? saturate(1 - (mine.triggerTime - mine.age) / 0.27)
      : 0;

    if (mine.age >= mine.fuse ||
      (mine.triggered && mine.age >= mine.triggerTime)) {
      burstMine(state, mine, null);
    } else if (mine.x < bounds.left - 0.83 ||
      mine.age > mine.life) {
      removeEntity(state, mine);
    }
  }
}

function updatePickups(state, dt) {
  const hero = state.hero;

  for (let i = state.pickups.length - 1; i >= 0; i--) {
    const pickup = state.pickups[i];

    pickup.age += dt;

    const dx = hero.x - pickup.x;
    const dy = hero.y - pickup.y;
    const distance = Math.hypot(dx, dy);

    const magnetRadius = number(
      pickup.magnetRadius,
      FLIGHT.pickupMagnetRadius, 2.15
    );

    if (distance < magnetRadius || pickup.attracted) {
      pickup.attracted = true;

      const speed = FLIGHT.pickupMagnetSpeed ?? 9.5;
      const response = FLIGHT.pickupMagnetAcceleration ?? 7.8;
      const inverse = 1 / Math.max(0.001, distance);

      pickup.vx = damp(pickup.vx, dx * inverse * speed, response, dt);
      pickup.vy = damp(pickup.vy, dy * inverse * speed, response, dt);
    } else {
      pickup.vx = damp(pickup.vx, -2.01, 2.9, dt);

      pickup.vy = damp(
        pickup.vy,
        Math.sin(pickup.age * 2.61 + pickup.phaseOffset) * 0.29,
        3.7, dt
      );
    }

    pickup.x += pickup.vx * dt;
    pickup.y += pickup.vy * dt;

    pickup.angle += dt * 1.3;

    if (pickup.age >= pickup.life ||
      pickup.x < state.bounds.left - 0.87) {
      removeEntity(state, pickup);
    }
  }
}

function updateDebris(state, dt) {
  for (let i = state.debris.length - 1; i >= 0; i--) {
    const debris = state.debris[i];

    debris.age += dt;
    debris.x += debris.vx * dt;
    debris.y += debris.vy * dt;
    debris.z += debris.vz * dt;
    debris.angle += debris.spin * dt;

    const drag = Math.exp(-dt * (debris.drag ?? 0.61));

    debris.vx *= drag;
    debris.vy *= drag;
    debris.vz *= drag;

    if (debris.age >= debris.life) {
      removeEntity(state, debris);
    }
  }
}

export function updateProjectiles(state, dt) {
  updateShotList(state, state.friendly, true, dt);
  updateShotList(state, state.hostile, false, dt);

  updateHazards(state, dt);
  updatePickups(state, dt);
  updateDebris(state, dt);
}

export function activateSpecial(state) {
  const hero = state.hero;
  const special = state.special;

  if (special.active || hero.dead ||
    hero.specialCooldown > 0 ||
    hero.charge + EPSILON < hero.maxCharge) {
    return false;
  }

  hero.charge = 0;
  hero.specialCharge = 0;
  hero.specialReady = false;

  hero.specialCooldown = number(
    SPECIAL.cooldown, SPECIAL.recoveryTime, 0.73
  );

  special.id++;
  special.type = 'longRest';
  special.kind = 'special';
  special.active = true;
  special.charge = 0;
  special.ready = false;

  special.age = 0;
  special.progress = 0;
  special.radius = 0;
  special.previousRadius = 0;
  special.strength = 0;
  special.released = false;
  special.pulseCount = 0;
  special.hits = 0;

  special.x = hero.muzzleX;
  special.y = hero.muzzleY;
  special.z = 0.13;

  special.duration = Math.max(0.41, number(
    SPECIAL.duration, SPECIAL.activeDuration, 1.19
  ));

  special.windup = Math.min(
    special.duration * 0.39,
    number(SPECIAL.windup, SPECIAL.anticipation, 0.137)
  );

  special.maxRadius = Math.max(
    Math.hypot(state.bounds.width, state.bounds.height) + 1,
    number(SPECIAL.radius, SPECIAL.maxRadius, 13.7)
  );

  hero.invulnerable = Math.max(
    hero.invulnerable,
    special.duration + 0.19
  );

  state.stats.specials++;
  state.specialTriggered = true;

  state.emit(EVENT.SPECIAL, {
    id: special.id,
    name: 'THE LONG REST',
    x: special.x,
    y: special.y,
    z: special.z,
    duration: special.duration,
    maxRadius: special.maxRadius
  });

  state.emit(EVENT.SPECIAL_START, {
    id: special.id,
    x: special.x,
    y: special.y,
    duration: special.duration,
    windup: special.windup,
    strength: 1
  });

  return true;
}

export function updateSpecial(state, dt) {
  const special = state.special;

  if (!special.active) {
    special.timeScale = 1;
    return;
  }

  special.age += dt;
  special.progress = saturate(special.age / special.duration);

  const t = special.age;
  const windup = special.windup;
  const duration = special.duration;

  if (t < windup) {
    special.x = state.hero.muzzleX;
    special.y = state.hero.muzzleY;
    special.strength = smooth(0, windup, t);
  } else {
    if (!special.released) {
      special.released = true;

      state.emit(EVENT.SPECIAL_PULSE, {
        id: special.id,
        x: special.x,
        y: special.y,
        z: special.z,
        radius: special.maxRadius,
        strength: 1,
        pulse: 0
      });
    }

    const progress = saturate(
      (t - windup) / Math.max(0.01, duration * 0.61)
    );

    special.radius = special.maxRadius *
      (1 - Math.pow(1 - progress, 2.17));

    special.strength = 1 - smooth(
      duration * 0.57, duration, t
    );

    if (special.pulseCount === 0 && progress >= 0.43) {
      special.pulseCount = 1;

      state.emit(EVENT.SPECIAL_PULSE, {
        id: special.id,
        x: special.x,
        y: special.y,
        radius: special.maxRadius * 0.71,
        strength: 0.59,
        pulse: 1
      });
    }
  }

  special.timeScale = lerp(
    1,
    number(SPECIAL.timeScale, SPECIAL.slowMotion, 0.29),
    smooth(0, 0.12, special.progress) *
      (1 - smooth(0.43, 0.86, special.progress))
  );

  if (special.age >= special.duration) {
    special.active = false;
    special.timeScale = 1;
    special.strength = 0;

    state.emit(EVENT.SPECIAL_END, {
      id: special.id,
      hits: special.hits,
      x: special.x,
      y: special.y
    });
  }
}

function dogHome(state) {
  const hero = state.hero;
  const dog = state.dog;

  dog.homeX = hero.x + 0.69;
  dog.homeY = hero.y - 0.43;
  dog.homeZ = 0.14;
}

function bark(state, strength = 1) {
  const dog = state.dog;

  dog.barkTime = state.time;
  dog.bark = 1;

  state.emit(EVENT.DOG_BARK, {
    id: dog.id,
    x: dog.x,
    y: dog.y,
    z: dog.z,
    strength,
    size: strength
  });
}

function fetchTarget(state) {
  const dog = state.dog;

  let best = null;
  let bestScore = Infinity;

  for (const tether of state.tethers) {
    if (!tether.active || tether.broken || !tether.visible) continue;

    const value = Math.abs(tether.x - 2.13) * 0.31 +
      Math.abs(tether.y) * 0.21 - 2.39;

    if (value < bestScore) {
      bestScore = value;
      best = tether;
    }
  }

  for (const enemy of state.enemies) {
    if (!validTarget(enemy) || enemy.x < dog.homeX + 0.81 ||
      enemy.x > state.bounds.right + 0.17) continue;

    const distance = Math.hypot(
      enemy.x - dog.homeX,
      enemy.y - dog.homeY
    );

    const value = Math.abs(distance - 5.71) * 0.23 +
      Math.abs(enemy.y) * 0.17 +
      (enemy.type === 'suture' ? -1.51 :
        enemy.type === 'bell' ? -0.73 : 0);

    if (value < bestScore) {
      bestScore = value;
      best = enemy;
    }
  }

  return best;
}

export function startFetch(state, target = null) {
  const dog = state.dog;

  if (dog.fetching || dog.fetchCooldown > 0 ||
    state.hero.dead) return false;

  dogHome(state);

  target = target ?? fetchTarget(state);

  dog.fetchId++;
  dog.fetching = true;
  dog.returning = false;
  dog.attached = false;
  dog.sleeping = false;
  dog.carrying = false;

  dog.state = dog.mode = dog.behavior = 'fetch';
  dog.fetchTime = 0;
  dog.fetchProgress = 0;
  dog.fetchHits = 0;
  dog.fetchRequested = false;

  dog.startX = dog.homeX;
  dog.startY = dog.homeY;
  dog.startZ = dog.homeZ;

  dog.x = dog.px = dog.startX;
  dog.y = dog.py = dog.startY;
  dog.z = dog.pz = dog.startZ;

  dog.target = entityHandle(target);
  dog.targetId = target?.id ?? null;

  dog.endX = clamp(
    target?.x ?? 3.71,
    Math.max(0.31, dog.startX + 1.51),
    state.bounds.right - 0.19
  );

  dog.endY = clamp(
    target?.y ?? 0.71,
    state.bounds.bottom + 0.47,
    state.bounds.top - 0.47
  );

  dog.endZ = 0.17;
  dog.targetX = dog.endX;
  dog.targetY = dog.endY;

  dog.fetchDuration = state.mode === 'director'
    ? 2.71 : 2.47;

  dog.cableAX = dog.homeX;
  dog.cableAY = dog.homeY;
  dog.cableBX = dog.endX;
  dog.cableBY = dog.endY;

  dog.excitement = 1;
  dog.facing = 1;

  state.fetchTriggered = true;

  state.emit(EVENT.FETCH, {
    id: dog.fetchId,
    targetId: dog.targetId,
    x: dog.x,
    y: dog.y,
    targetX: dog.endX,
    targetY: dog.endY,
    duration: dog.fetchDuration
  });

  state.emit(EVENT.FETCH_START, {
    id: dog.fetchId,
    x: dog.x,
    y: dog.y,
    z: dog.z,
    targetX: dog.endX,
    targetY: dog.endY,
    targetId: dog.targetId,
    duration: dog.fetchDuration
  });

  bark(state, 1.19);

  return true;
}

export function updateClementine(state, dt) {
  const dog = state.dog;

  dog.age += dt;
  dog.fetchCooldown = Math.max(0, dog.fetchCooldown - dt);
  dog.bark = Math.max(0, dog.bark - dt * 4.1);

  dogHome(state);

  if (!dog.fetching) {
    dog.x = dog.homeX;
    dog.y = dog.homeY;
    dog.z = dog.homeZ;

    dog.vx = state.hero.vx;
    dog.vy = state.hero.vy;

    dog.attached = true;
    dog.leap = 0;

    const cueDog = state.cue?.dog;
    const resting = state.phase === 'title' ||
      state.phase === 'epilogue' ||
      state.phase === 'victory';

    dog.sleeping = resting ||
      (state.phase === 'capture' && cueDog === 'sleep');

    dog.state = dog.mode = dog.behavior = dog.sleeping
      ? 'sleep'
      : cueDog && !['fetch', 'run', 'return'].includes(cueDog)
        ? cueDog : 'ride';

    dog.excitement = damp(
      dog.excitement,
      dog.sleeping ? 0 : cueDog === 'alert' ? 0.81 : 0.39,
      4.1, dt
    );

    const manualFetch = state.mode === 'player' &&
      state.stage === 2 && state.phase === 'stage' &&
      state.stageElapsed >= 3.71 &&
      !state.fetchTriggered &&
      (state.tethers.length > 0 || state.enemies.length >= 3);

    if ((manualFetch || dog.fetchRequested) &&
      dog.fetchCooldown <= 0) {
      startFetch(state);
    }

    return;
  }

  dog.fetchTime += dt;

  const t = saturate(dog.fetchTime / dog.fetchDuration);
  dog.fetchProgress = t;

  const target = resolveHandle(state, dog.target);

  if (target && target.active && t < 0.41) {
    dog.endX = damp(
      dog.endX,
      clamp(target.x, 0.41, state.bounds.right - 0.17),
      7.9, dt
    );

    dog.endY = damp(
      dog.endY,
      clamp(target.y, state.bounds.bottom + 0.39, state.bounds.top - 0.39),
      8.7, dt
    );
  }

  dog.targetX = dog.endX;
  dog.targetY = dog.endY;

  const previousX = dog.x;
  const previousY = dog.y;

  if (t < 0.49) {
    const u = saturate(t / 0.49);
    const travel = smoother(0, 1, u);

    dog.x = lerp(dog.startX, dog.endX, travel);
    dog.y = lerp(dog.startY, dog.endY, travel) +
      Math.sin(u * Math.PI) * 0.91;

    dog.z = lerp(dog.startZ, dog.endZ, travel) +
      Math.sin(u * Math.PI) * 0.39;

    dog.leap = Math.sin(u * Math.PI);
    dog.facing = 1;
    dog.state = dog.behavior = dog.mode = 'fetch';
  } else {
    const u = saturate((t - 0.49) / 0.51);
    const travel = smoother(0, 1, u);

    if (!dog.returning) {
      dog.returning = true;
      dog.carrying = true;
      bark(state, 1.37);
    }

    dog.x = lerp(dog.endX, dog.homeX, travel);
    dog.y = lerp(dog.endY, dog.homeY, travel) -
      Math.sin(u * Math.PI) * 0.57;

    dog.z = lerp(dog.endZ, dog.homeZ, travel) +
      Math.sin(u * Math.PI) * 0.63;

    dog.leap = Math.sin(u * Math.PI);
    dog.facing = -1;
    dog.state = dog.behavior = dog.mode = 'return';
  }

  dog.vx = (dog.x - previousX) / Math.max(EPSILON, dt);
  dog.vy = (dog.y - previousY) / Math.max(EPSILON, dt);

  dog.angle = Math.atan2(
    dog.vy,
    Math.max(0.3, Math.abs(dog.vx))
  ) * dog.facing;

  dog.cableAX = dog.homeX;
  dog.cableAY = dog.homeY;
  dog.cableBX = dog.x;
  dog.cableBY = dog.y;

  if (t >= 1) {
    dog.fetching = false;
    dog.returning = false;
    dog.carrying = false;
    dog.attached = true;

    dog.x = dog.homeX;
    dog.y = dog.homeY;
    dog.z = dog.homeZ;

    dog.fetchCooldown = 6.3;
    dog.state = dog.mode = dog.behavior = 'ride';
    dog.leap = 0;
    dog.angle = 0;
    dog.facing = 1;

    state.emit(EVENT.FETCH_END, {
      id: dog.fetchId,
      x: dog.x,
      y: dog.y,
      hits: dog.fetchHits
    });
  }
}

function chooseDrop(state, enemy) {
  if (enemy.drop === false || enemy.drop === 'none') return null;

  if (enemy.drop && enemy.drop !== true) {
    return pickupKey(enemy.drop);
  }

  const rng = state.streams.pickups;

  const chance = enemy.dropChance >= 0
    ? enemy.dropChance
    : number(
        PICKUPS.dropChance, PICKUPS.chance,
        SCORING.dropChance, 0.137
      );

  if (enemy.drop !== true && rng() >= chance) return null;

  const hurt = state.hero.hp < state.hero.maxHp;
  const tea = pickupData('tea');
  const winding = pickupData('winding');
  const capo = pickupData('capo');

  const teaWeight = number(tea.weight, tea.probability, 0.31) *
    (hurt ? 1.73 : 0.23);

  const windingWeight = number(
    winding.weight, winding.probability, 0.39
  );

  const capoWeight = number(
    capo.weight, capo.probability, 0.3
  );

  const value = rng() * (teaWeight + windingWeight + capoWeight);

  return value < teaWeight ? 'tea' :
    value < teaWeight + windingWeight ? 'winding' : 'capo';
}

function dropPickup(state, enemy, type) {
  const data = pickupData(type);
  const rng = state.streams.pickups;

  const pickup = spawnEntity(state, ENTITY_KIND.PICKUP, {
    type,
    pickupType: type,

    x: enemy.x,
    y: enemy.y,
    z: 0.11,

    vx: rng.range(-1.71, -0.83),
    vy: rng.signed() * 0.91,

    radius: number(data.radius, PICKUPS.radius, 0.19),
    hitRadius: number(data.radius, PICKUPS.radius, 0.19),
    collectRadius: number(data.collectRadius, PICKUPS.collectRadius, 0.39),

    life: number(data.life, data.lifetime, PICKUPS.lifetime, 7.31),
    phaseOffset: rng.angle(),
    magnetRadius: number(
      data.magnetRadius, FLIGHT.pickupMagnetRadius, 2.15
    ),

    attracted: false,
    score: number(data.score, PICKUPS.score, 75)
  });

  if (!pickup) return null;

  state.emit(EVENT.PICKUP_SPAWN, {
    id: pickup.id,
    entityId: pickup.id,
    pickupType: type,
    x: pickup.x,
    y: pickup.y,
    z: pickup.z
  });

  return pickup;
}

export function collectPickup(state, pickup) {
  if (!pickup?.active || pickup.removed) return false;

  const hero = state.hero;
  const type = pickupKey(pickup.pickupType ?? pickup.type);
  const data = pickupData(type);

  let duration = 0;
  let repaired = 0;

  if (type === 'tea') {
    const before = hero.hp;
    const amount = number(
      data.repair, data.heal, data.amount, data.health, 2
    );

    hero.hp = Math.min(hero.maxHp, hero.hp + amount);
    hero.health = hero.hp;
    hero.healthNormalized = hero.hp / hero.maxHp;

    repaired = hero.hp - before;

    if (repaired > 0) {
      state.emit(EVENT.HERO_HEAL, {
        amount: repaired,
        hp: hero.hp,
        maxHp: hero.maxHp,
        x: hero.x,
        y: hero.y
      });
    } else {
      addCharge(state, hero.maxCharge * 0.13);
    }
  } else if (type === 'winding') {
    duration = number(data.duration, data.seconds, 6.7);

    hero.winding = Math.min(
      duration * 1.73,
      Math.max(hero.winding, duration) +
        Math.min(hero.winding * 0.39, duration * 0.73)
    );

    hero.harmonyTime = hero.winding;
  } else {
    duration = number(data.duration, data.seconds, 5.3);

    hero.capo = Math.min(
      duration * 1.73,
      Math.max(hero.capo, duration) +
        Math.min(hero.capo * 0.39, duration * 0.73)
    );

    hero.rapidTime = hero.capo;
    hero.fireCooldown = Math.min(
      hero.fireCooldown, baseInterval() * 0.5
    );
  }

  state.stats.pickups++;

  giveScore(
    state,
    number(pickup.score, data.score, 75),
    'pickup', pickup, false
  );

  state.emit(EVENT.PICKUP, {
    id: pickup.id,
    entityId: pickup.id,
    pickupType: type,
    name: data.name ?? (
      type === 'tea' ? 'SWEET TEA' :
        type === 'capo' ? 'BRASS CAPO' : 'COPPER WINDING'
    ),
    x: pickup.x,
    y: pickup.y,
    z: pickup.z,
    duration,
    repaired,
    hp: hero.hp,
    maxHp: hero.maxHp
  });

  removeEntity(state, pickup);
  return true;
}

function sourceInfo(source) {
  return {
    sourceId: source?.id ?? null,
    sourceKind: source?.kind ?? null,
    sourceType: source?.type ?? null,
    string: source?.string ?? null
  };
}

function breakTether(state, tether, source) {
  if (!tether?.active || tether.broken) return;

  tether.broken = true;
  tether.armed = false;

  const a = resolveHandle(state, tether.a);
  const b = resolveHandle(state, tether.b);

  for (const enemy of [a, b]) {
    if (!enemy) continue;

    enemy.linked = false;
    enemy.tetherActive = false;
    enemy.partner = null;
    enemy.tetherId = null;
  }

  state.emit(EVENT.TETHER_BREAK, {
    id: tether.id,
    x: tether.x,
    y: tether.y,
    ax: tether.ax,
    ay: tether.ay,
    bx: tether.bx,
    by: tether.by,
    aId: tether.aId,
    bId: tether.bId,
    ...sourceInfo(source)
  });

  removeEntity(state, tether);
}

function spawnWreckage(state, enemy) {
  const rng = state.streams.debris;
  const count = enemy.type === 'crown' ? 4 : 2;

  for (let i = 0; i < count; i++) {
    const angle = rng.angle();
    const speed = rng.range(0.79, 3.67);

    const piece = spawnEntity(state, ENTITY_KIND.DEBRIS, {
      type: enemy.type,
      enemyType: enemy.type,
      partIndex: i,

      x: enemy.x,
      y: enemy.y,
      z: enemy.z,

      vx: Math.cos(angle) * speed + enemy.vx * 0.29,
      vy: Math.sin(angle) * speed + enemy.vy * 0.29,
      vz: rng.signed() * 1.37,

      angle: rng.angle(),
      spin: rng.signed() * 7.31,
      drag: rng.range(0.37, 1.11),
      life: rng.range(0.57, 1.63),
      scale: rng.range(0.17, 0.41),

      radius: 0.031,
      hitRadius: 0,
      collidable: false
    });

    if (!piece) break;
  }
}

export function destroyEnemy(state, enemy, source = null) {
  if (!enemy?.active || enemy.destroyed || enemy.dead) return false;

  if (enemy.kind === ENTITY_KIND.HAZARD) {
    burstMine(state, enemy, source ?? { type: 'note' });
    return true;
  }

  enemy.dead = true;
  enemy.destroyed = true;
  enemy.hp = 0;
  enemy.health = 0;

  state.stats.kills++;

  const chain = source?.kind === ENTITY_KIND.DOG ||
    source?.type === 'longRest' || source?.type === 'chain';

  registerKill(state, enemy, source);

  const strength = enemy.type === 'crown' ? 1.51 :
    enemy.type === 'bell' ? 1.29 :
      enemy.type === 'ledger' ? 1.17 :
        enemy.type === 'needle' ? 0.79 : 1;

  const event = {
    id: enemy.id,
    entityId: enemy.id,
    enemyType: enemy.type,
    x: enemy.x,
    y: enemy.y,
    z: enemy.z,
    vx: enemy.vx,
    vy: enemy.vy,
    radius: enemy.radius,
    strength,
    combo: state.combo,
    score: state.score,
    chain,
    seed: enemy.seed,
    ...sourceInfo(source)
  };

  state.emit(EVENT.ENEMY_DESTROYED, event);

  state.emit(EVENT.EXPLOSION, {
    ...event,
    style: enemy.type === 'crown' ? 'heavy' :
      enemy.type === 'bell' ? 'carrier' :
        chain ? 'chain' : 'enemy'
  });

  if (enemy.tetherId != null) {
    const tether = resolveHandle(state, enemy.tetherId);

    if (tether?.kind === ENTITY_KIND.TETHER) {
      breakTether(state, tether, source);
    }
  }

  spawnWreckage(state, enemy);

  const drop = chooseDrop(state, enemy);
  if (drop) dropPickup(state, enemy, drop);

  removeEntity(state, enemy);

  return true;
}

function updateBossHealth(boss) {
  let hp = 0;

  for (const part of boss.parts) hp += Math.max(0, part.hp);

  boss.hp = boss.health = hp;
  boss.healthNormalized = saturate(hp / Math.max(1, boss.maxHp));
}

function destroyBossPart(state, part, source) {
  const boss = state.boss;

  if (part.destroyed) return;

  part.hp = 0;
  part.health = 0;
  part.healthNormalized = 0;

  part.destroyed = true;
  part.detached = part.id !== 'core';
  part.vulnerable = false;
  part.exposed = false;
  part.destroyedAt = state.time;

  state.stats.bossParts++;

  updateBossHealth(boss);

  const strength = part.id === 'core' ? 3.71 : 1.77;

  const payload = {
    id: boss.id,
    part: part.id,
    partId: part.id,
    x: part.x,
    y: part.y,
    z: part.z,
    strength,
    hp: boss.hp,
    maxHp: boss.maxHp,
    ...sourceInfo(source)
  };

  state.emit(EVENT.BOSS_PART, payload);
  state.emit(EVENT.BOSS_PART_DESTROYED, payload);

  if (part.id !== 'core') {
    giveScore(state, number(
      SCORING.bossPart, BOSS.partScore, 1850
    ), 'bossPart', part);

    addCharge(state, state.hero.maxCharge * 0.19);

    state.emit(EVENT.EXPLOSION, {
      ...payload,
      style: 'spool'
    });

    return;
  }

  boss.destroyed = true;
  boss.defeated = true;
  boss.breakingApart = true;
  boss.destroyedAt = state.time;

  boss.phase = 'collapse';
  boss.state = 'collapse';
  boss.behavior = 'collapse';

  boss.destructionElapsed = 0;
  boss.deathTimeElapsed = 0;
  boss.attackCharge = 0;
  boss.telegraph = 0;
  boss.charging = false;

  boss.hp = boss.health = 0;
  boss.healthNormalized = 0;

  state.bossDestroyed = true;

  state.hero.invulnerable = Math.max(
    state.hero.invulnerable, 4.7
  );

  giveScore(state, number(
    SCORING.boss, SCORING.bossBonus,
    BOSS.score, 25000
  ), 'deedholder', boss, false);

  state.emit(EVENT.BOSS_DESTROYED, {
    ...payload,
    id: boss.id,
    x: boss.x,
    y: boss.y,
    z: boss.z,
    score: state.score,
    combo: state.combo,
    seed: hash32(state.seed ^ 0xdea41904)
  });

  state.emit(EVENT.EXPLOSION, {
    ...payload,
    x: boss.x,
    y: boss.y,
    z: boss.z,
    style: 'boss',
    strength: 4.31
  });

  for (let i = state.hostile.length - 1; i >= 0; i--) {
    removeEntity(state, state.hostile[i]);
  }
}

export function applyDamage(state, target, amount, source = null) {
  if (!target || target.active === false ||
    target.dead || target.destroyed ||
    !(amount > 0) || !Number.isFinite(amount)) {
    return 0;
  }

  if (target.invulnerable > 0) return 0;

  if (target.kind === ENTITY_KIND.BOSS) {
    return applyDamage(state, target.core, amount, source);
  }

  if (target.kind === ENTITY_KIND.BOSS_PART && !target.vulnerable) {
    state.emit(EVENT.SHIELD_HIT, {
      id: state.boss.id,
      part: target.id,
      x: target.x,
      y: target.y,
      z: target.z,
      strength: 0.69,
      blocked: true,
      ...sourceInfo(source)
    });

    return 0;
  }

  const before = target.hp;

  target.hp = Math.max(0, target.hp - amount);
  target.health = target.hp;

  target.healthNormalized = saturate(
    target.hp / Math.max(EPSILON, target.maxHp)
  );

  target.hitFlash = 1;

  const dealt = before - target.hp;

  if (target.kind === ENTITY_KIND.HERO) {
    const hero = target;

    hero.invulnerable = number(
      HERO.invulnerability,
      HERO.invulnerabilityTime,
      HERO.invulnerableDuration,
      HERO.hitInvulnerability, 1.27
    );

    hero.invulnerability = hero.invulnerable;
    hero.invulnerableTime = hero.invulnerable;
    hero.impact = 1;

    hero.vx -= number(FLIGHT.collisionPush, 0.14) * 4.7;

    state.stats.damageTaken += dealt;

    endCombo(state);

    addCharge(state, number(
      SPECIAL.chargeOnDamage,
      SPECIAL.damageCharge,
      hero.maxCharge * 0.1
    ));

    state.emit(EVENT.HERO_HIT, {
      id: hero.id,
      x: hero.x,
      y: hero.y,
      z: hero.z,
      amount: dealt,
      hp: hero.hp,
      maxHp: hero.maxHp,
      invulnerability: hero.invulnerable,
      ...sourceInfo(source)
    });

    if (hero.hp <= 0) {
      hero.dead = true;
      hero.state = hero.behavior = 'defeated';
    }
  } else if (target.kind === ENTITY_KIND.BOSS_PART) {
    const boss = state.boss;

    updateBossHealth(boss);

    boss.hitFlash = 1;
    state.stats.hits++;

    state.emit(EVENT.BOSS_HIT, {
      id: boss.id,
      part: target.id,
      partId: target.id,
      x: target.x,
      y: target.y,
      z: target.z,
      amount: dealt,
      hp: target.hp,
      maxHp: target.maxHp,
      bossHp: boss.hp,
      bossMaxHp: boss.maxHp,
      ...sourceInfo(source)
    });

    if (target.hp <= 0) destroyBossPart(state, target, source);
  } else {
    state.stats.hits++;

    state.emit(EVENT.ENEMY_HIT, {
      id: target.id,
      entityId: target.id,
      enemyType: target.type,
      x: target.x,
      y: target.y,
      z: target.z,
      hp: target.hp,
      maxHp: target.maxHp,
      amount: dealt,
      ...sourceInfo(source)
    });

    if (target.hp <= 0) {
      destroyEnemy(state, target, source);
    }
  }

  return dealt;
}

function impact(state, shot, target, contact, style = 'note') {
  state.emit(EVENT.IMPACT, {
    id: shot.id,
    entityId: shot.id,
    targetId: target.id,
    targetType: target.type,
    x: contact.x,
    y: contact.y,
    z: contact.z,
    vx: shot.vx,
    vy: shot.vy,
    color: shot.color,
    string: shot.string,
    style,
    strength: shot.harmony ? 0.57 : 1
  });
}

function hitShield(state, shot, enemy, contact) {
  if (!enemy.shieldActive || enemy.shield <= 0 || shot.ignoreShield) {
    return;
  }

  enemy.shield = Math.max(0, enemy.shield - shot.damage);
  enemy.shieldHP = enemy.shield;
  enemy.shieldFlash = 1;

  state.emit(EVENT.SHIELD_HIT, {
    id: enemy.id,
    entityId: enemy.id,
    shotId: shot.id,
    x: contact.x,
    y: contact.y,
    z: contact.z,
    shield: enemy.shield,
    maxShield: enemy.maxShield,
    strength: 1
  });

  if (enemy.shield <= 0) {
    enemy.shieldActive = false;
    enemy.shielded = false;
    enemy.shieldCooldown = 3.61;

    giveScore(state, 55, 'shield', enemy);

    state.emit(EVENT.SHIELD_BREAK, {
      id: enemy.id,
      x: enemy.x,
      y: enemy.y,
      z: enemy.z,
      radius: enemy.shieldRadius
    });
  }

  removeEntity(state, shot);
}

function hitNote(state, shot, target, contact) {
  if (shot.lastHitId === target.id &&
    shot.lastHitTick >= state.tick - 1) return;

  impact(
    state, shot, target, contact,
    target.kind === ENTITY_KIND.BOSS_PART ? 'boss' : 'note'
  );

  const targetId = target.id;

  applyDamage(state, target, shot.damage, shot);

  if (!shot.active) return;

  if (shot.pierce > 0 && target.kind !== ENTITY_KIND.BOSS_PART) {
    shot.pierce--;
    shot.lastHitId = targetId;
    shot.lastHitTick = state.tick;
    shot.damage *= 0.79;
  } else {
    removeEntity(state, shot);
  }
}

function dogHit(state, dog, object) {
  if (object._fetchStamp === dog.fetchId) return;

  object._fetchStamp = dog.fetchId;

  if (object.kind === ENTITY_KIND.HOSTILE) {
    removeEntity(state, object);
    return;
  }

  const position = {
    x: object.x,
    y: object.y,
    z: object.z ?? 0
  };

  dog.fetchHits++;
  dog.carrying = true;

  state.emit(EVENT.FETCH_HIT, {
    id: dog.fetchId,
    targetId: object.id,
    targetType: object.type,
    ...position,
    hits: dog.fetchHits
  });

  if (object.kind === ENTITY_KIND.TETHER) {
    const a = resolveHandle(state, object.a);
    const b = resolveHandle(state, object.b);

    breakTether(state, object, dog);

    for (const enemy of [a, b]) {
      if (enemy?.active) {
        enemy._fetchStamp = dog.fetchId;
        applyDamage(state, enemy, enemy.hp, dog);
      }
    }
  } else {
    applyDamage(state, object, object.hp, dog);
  }

  // A cable pulled through a packed formation transfers its oscillation
  // to nearby collection equipment. Each link has a finite reach.
  const queue = [position];

  let index = 0;
  let chained = 0;

  while (index < queue.length && chained < 10) {
    const center = queue[index++];

    for (let i = state.enemies.length - 1; i >= 0; i--) {
      const enemy = state.enemies[i];

      if (enemy._fetchStamp === dog.fetchId ||
        enemy.delay > 0 || !enemy.active) continue;

      const dx = enemy.x - center.x;
      const dy = enemy.y - center.y;

      if (dx * dx + dy * dy > 1.51 * 1.51) continue;

      enemy._fetchStamp = dog.fetchId;

      queue.push({
        x: enemy.x,
        y: enemy.y,
        z: enemy.z
      });

      dog.fetchHits++;
      chained++;

      applyDamage(state, enemy, enemy.hp, {
        id: dog.id,
        kind: ENTITY_KIND.DOG,
        type: 'chain'
      });

      if (chained >= 10) break;
    }
  }

  if (chained > 0) state.stats.chains += chained;
}

function hitSpecial(state, special, object) {
  if (!special.active || !special.released ||
    object._specialStamp === special.id) return;

  object._specialStamp = special.id;

  if (object.kind === ENTITY_KIND.HOSTILE) {
    if ((object.id & 3) === 0) {
      state.emit(EVENT.IMPACT, {
        id: object.id,
        x: object.x,
        y: object.y,
        z: object.z,
        style: 'cancel',
        color: 0xffe593,
        strength: 0.41
      });
    }

    removeEntity(state, object);
    return;
  }

  if (object.kind === ENTITY_KIND.TETHER) {
    breakTether(state, object, special);
    return;
  }

  if (object.kind === ENTITY_KIND.BOSS_PART) {
    const damage = number(
      SPECIAL.bossDamage, SPECIAL.damageToBoss,
      object.maxHp * 0.29
    );

    applyDamage(state, object, damage, special);
  } else {
    const damage = Math.max(
      object.hp,
      number(SPECIAL.damage, 99)
    );

    applyDamage(state, object, damage, special);
  }

  special.hits++;
}

function graze(state, object, contact) {
  if (object.grazed || state.hero.dead) return;

  object.grazed = true;
  state.stats.grazes++;

  const bonus = number(
    SCORING.graze, SCORING.grazeBonus,
    SCORING.nearMiss, 45
  );

  giveScore(state, bonus, 'graze', object);

  addCharge(state, number(
    SPECIAL.chargePerGraze, SPECIAL.grazeCharge,
    state.hero.maxCharge * 0.029
  ));

  state.emit(EVENT.GRAZE, {
    id: object.id,
    x: contact.x,
    y: contact.y,
    z: contact.z,
    vx: object.vx,
    vy: object.vy,
    enemyType: object.type,
    bonus,
    combo: state.combo
  });
}

function currentContact(record) {
  const a = record.a;
  const b = record.b;

  if (!a || !b || a.active === false || b.active === false) return false;

  if (a.id !== record.aId || b.id !== record.bId) return false;

  if (record.aGeneration != null &&
    a.generation !== record.aGeneration) return false;

  if (record.bGeneration != null &&
    b.generation !== record.bGeneration) return false;

  if (a.removed || b.removed || a.dead || b.dead) return false;

  return true;
}

export function resolveContacts(state, contacts = state.contacts) {
  let resolved = 0;

  for (let i = 0; i < contacts.length; i++) {
    const record = contacts[i];

    if (!currentContact(record)) continue;

    const a = record.a;
    const b = record.b;

    switch (record.type) {
      case 'special':
        hitSpecial(state, a, b);
        break;

      case 'fetch':
      case 'fetchTether':
        if (a.fetching) dogHit(state, a, b);
        break;

      case 'shield':
        hitShield(state, a, b, record);
        break;

      case 'note':
      case 'boss':
        if (!b.destroyed) hitNote(state, a, b, record);
        break;

      case 'pickup':
        collectPickup(state, a);
        break;

      case 'hostile':
        if (b.invulnerable <= 0) {
          applyDamage(state, b, a.damage || 1, a);
        }

        if (a.active) removeEntity(state, a);
        break;

      case 'hazard':
        if (a.armed) burstMine(state, a, b);
        break;

      case 'ram':
        if (b.invulnerable <= 0 && !a.contacted) {
          a.contacted = true;

          applyDamage(state, b, a.damage || 1, a);

          if (a.active) {
            state.emit(EVENT.EXPLOSION, {
              id: a.id,
              enemyType: a.type,
              x: a.x,
              y: a.y,
              z: a.z,
              style: 'collision',
              strength: 0.83
            });

            removeEntity(state, a);
          }
        }
        break;

      case 'cable':
        if (b.armed && !b.broken && a.invulnerable <= 0) {
          applyDamage(state, a, b.damage || 1, b);
        }
        break;

      case 'bossBody':
        if (a.invulnerable <= 0 && !b.destroyed) {
          applyDamage(state, a, 1, b);
        }
        break;

      case 'graze':
        graze(state, a, record);
        break;

      default:
        continue;
    }

    resolved++;
  }

  return resolved;
}

export function updateScoring(state, dt) {
  const hero = state.hero;

  if (state.comboTime > 0) {
    state.comboTime = Math.max(0, state.comboTime - dt);
    state.comboTimer = state.comboTime;

    if (state.comboTime <= 0) endCombo(state);
  }

  if (state.phase === 'stage' || state.phase === 'boss') {
    const passive = number(
      SPECIAL.passiveRate,
      SPECIAL.chargePerSecond,
      SPECIAL.passiveCharge,
      hero.maxCharge * 0.009
    );

    addCharge(state, passive * dt);
  }

  hero.specialReady = hero.charge >= hero.maxCharge &&
    hero.specialCooldown <= 0 && !state.special.active;

  hero.specialCharge = hero.charge;

  state.special.ready = hero.specialReady;
  state.special.charge = hero.charge;
  state.special.cooldown = hero.specialCooldown;

  state.stats.score = state.score;
  state.stats.maxCombo = Math.max(
    state.stats.maxCombo, state.combo
  );
}