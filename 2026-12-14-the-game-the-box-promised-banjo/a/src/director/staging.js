import {
  clamp, smooth, hash32
} from '../core/math.js';

import { GAME } from '../data/game.js';
import { spawnFormation } from '../sim/opponents.js';

const FOREGROUND = [
  {
    at: 12.01,
    stage: 1,
    id: 'first-inspection',
    limit: 10,
    members: [
      {
        type: 'needle',
        x: 2.83, y: 0.17,
        targetX: 1.69, targetY: 0.19,
        entryDuration: 0.43,
        holdDuration: 0.47,
        fireDelay: 0.79,
        drop: 'winding'
      },
      {
        type: 'needle',
        x: 3.79, y: 0.93,
        targetX: 2.19, targetY: 0.81,
        entryDuration: 0.61,
        holdDuration: 0.53,
        fireDelay: 0.87
      },
      {
        type: 'needle',
        x: 4.31, y: -0.87,
        targetX: 2.53, targetY: -0.71,
        entryDuration: 0.69,
        holdDuration: 0.61,
        fireDelay: 0.97
      }
    ]
  },
  {
    at: 15.87,
    stage: 1,
    id: 'right-of-way',
    limit: 9,
    members: [
      {
        type: 'clasp', x: 4.5, y: 1.5,
        targetX: 1.71, targetY: 1.01,
        entryDuration: 0.67, holdDuration: 0.77,
        drop: 'capo'
      },
      {
        type: 'bell', x: 5.2, y: -1.25,
        targetX: 2.67, targetY: -1.21,
        entryDuration: 0.93
      }
    ]
  },
  {
    at: 20.18,
    stage: 1,
    id: 'double-entry',
    limit: 10,
    members: [
      {
        type: 'ledger', x: 4.7, y: 0.7,
        targetX: 2.1, targetY: 0.84,
        entryDuration: 0.71
      },
      {
        type: 'needle', x: 5.1, y: -0.7,
        targetX: 2.1, targetY: -0.78,
        entryDuration: 0.63
      }
    ]
  },
  {
    at: 26.02,
    stage: 2,
    id: 'the-nave',
    limit: 9,
    members: [
      {
        type: 'crown', x: 4.8, y: 1.54,
        targetX: 3.24, targetY: 1.3,
        entryDuration: 0.67, amplitude: 0.32
      },
      {
        type: 'clasp', x: 4.2, y: -1.21,
        targetX: 2.11, targetY: -1.06,
        entryDuration: 0.65, drop: 'tea'
      }
    ]
  },
  {
    at: 28.47,
    stage: 2,
    id: 'clementines-cable',
    limit: 20,
    members: [
      {
        type: 'suture', x: 4.77, y: 1.51,
        targetX: 2.67, targetY: 1.03,
        entryDuration: 0.49,
        holdDuration: 4.51,
        fireDelay: 2.41,
        side: 1
      },
      {
        type: 'suture', x: 4.81, y: -1.37,
        targetX: 2.69, targetY: -0.87,
        entryDuration: 0.51,
        holdDuration: 4.51,
        fireDelay: 2.41,
        side: -1
      },
      {
        type: 'bell', x: 5.31, y: 1.8,
        targetX: 3.84, targetY: 1.57,
        entryDuration: 0.83,
        amplitude: 0.21, fireDelay: 2.21
      },
      {
        type: 'clasp', x: 5.19, y: -1.91,
        targetX: 3.67, targetY: -1.67,
        entryDuration: 0.71,
        holdDuration: 3.9, fireDelay: 3.3
      }
    ]
  },
  {
    at: 35.63,
    stage: 2,
    id: 'farewell-committee',
    limit: 10,
    members: [
      {
        type: 'needle', x: 4.9, y: 1.77,
        targetX: 1.71, targetY: 1.31,
        entryDuration: 0.54
      },
      {
        type: 'needle', x: 5.21, y: -1.07,
        targetX: 2.1, targetY: -1.17,
        entryDuration: 0.67
      },
      {
        type: 'ledger', x: 5.2, y: 0.35,
        targetX: 3.3, targetY: 0.23,
        entryDuration: 0.81
      }
    ]
  }
];

function steer(command, state, x, y, amount) {
  const h = state.hero;

  const cx = clamp(
    (x - h.x) * 1.62 - h.vx * 0.13,
    -1, 1
  );

  const cy = clamp(
    (y - h.y) * 1.47 - h.vy * 0.123,
    -1, 1
  );

  command.x = clamp(
    (command.x || 0) * (1 - amount) + cx * amount,
    -1, 1
  );

  command.y = clamp(
    (command.y || 0) * (1 - amount) + cy * amount,
    -1, 1
  );
}

function avoidIncoming(state, command) {
  const h = state.hero;

  let best = Infinity;
  let dodge = 0;

  for (const shot of state.hostile) {
    if (shot.delay > 0 || shot.armed === false || !shot.active) continue;

    const x = shot.x - h.x;
    const y = shot.y - h.y;

    const vx = shot.vx - h.vx;
    const vy = shot.vy - h.vy;
    const speed2 = vx * vx + vy * vy;

    if (speed2 < 0.00001) continue;

    const t = -(x * vx + y * vy) / speed2;

    if (t < 0 || t > 0.41) continue;

    const dx = x + vx * t;
    const dy = y + vy * t;

    const radius = (shot.hitRadius ?? 0.08) +
      (h.hitRadius ?? 0.25) + 0.125;

    if (dx * dx + dy * dy > radius * radius || t >= best) continue;

    best = t;

    dodge = Math.abs(dy) > 0.03
      ? (dy > 0 ? -1 : 1)
      : (h.y > 0 ? -1 : 1);
  }

  if (best < 0.34) {
    if (h.y > state.bounds.heroTop - 0.37) dodge = -1;
    if (h.y < state.bounds.heroBottom + 0.37) dodge = 1;

    const strength = 1 - smooth(0.17, 0.34, best);

    command.y = command.y * (1 - strength) + dodge * strength;
  }
}

export function createStaging() {
  let epoch = -1;
  let cursor = 0;
  let spawned = 0;
  let passes = 0;
  let requestedSpecial = false;
  let requestedFetch = false;
  let bossSeen = false;
  let previousTime = 0;

  function reset(nextEpoch = -1) {
    epoch = nextEpoch;
    cursor = 0;
    spawned = 0;
    passes = 0;
    requestedSpecial = false;
    requestedFetch = false;
    bossSeen = false;
    previousTime = 0;
  }

  function command(state, out, t) {
    if (epoch !== state.epoch) reset(state.epoch);

    out.x = Number.isFinite(out.x) ? out.x : 0;
    out.y = Number.isFinite(out.y) ? out.y : 0;

    out.pause = false;
    out.active = true;
    out.fire = true;
    out.firePressed = false;
    out.special = false;
    out.specialHeld = false;

    if (t < 26) {
      steer(
        out, state,
        -2.93 + Math.sin(t * 0.79) * 0.34,
        Math.sin(t * 1.27) * 0.79,
        0.31
      );
    } else if (t < 40) {
      const fetch = t >= 28.43 && t < 32.61;

      steer(
        out, state,
        fetch ? -2.84 : -2.97,
        fetch ? -0.35 : Math.sin(t * 1.11) * 0.88,
        fetch ? 0.69 : 0.32
      );

      if (t >= 28.44 && t < 30.76) {
        // Save the linked formation for Clementine. Her actual fetch
        // trajectory intersects its physical cable.
        out.fire = false;
      }

      if (t >= 29.16 && !requestedFetch &&
        state.phase === 'stage' && state.stage === 2) {
        state.dog.fetchRequested = true;
        requestedFetch = true;
      }
    } else if (t < 48) {
      steer(
        out, state,
        -2.81,
        -0.24 + Math.sin((t - 40) * 1.41) * 0.29,
        0.79
      );

      // Establish the formation before the chord. No wave is allowed
      // to spawn behind the collision front during the slow-motion shot.
      out.fire = t < 41.48 || t > 46.5;

      if (!requestedSpecial && t >= 42.85 &&
        state.hero.specialReady && !state.special.active) {
        out.special = true;
        out.specialHeld = true;
        requestedSpecial = true;
      }
    } else {
      const b = state.boss;

      if (!b.active || b.destroyed) {
        out.fire = false;

        steer(out, state, -2.71, -0.31, 0.79);
        return out;
      }

      let target = null;

      if (!b.upper.destroyed) target = b.upper;
      else if (!b.lower.destroyed) target = b.lower;
      else target = b.core;

      const y = clamp(
        target.y - 0.29,
        state.bounds.heroBottom + 0.29,
        state.bounds.heroTop - 0.29
      );

      steer(
        out, state,
        -2.73 + Math.sin(t * 1.39) * 0.21,
        y,
        0.81
      );

      const core = target.id === 'core';

      out.fire = Boolean(
        target.vulnerable &&
        (!core || t >= 55.67)
      );

      if (core && t < 55.67) {
        steer(out, state, -2.83, -0.43, 0.65);
      }
    }

    if (!state.special.active && state.hero.invulnerable < 0.23) {
      avoidIncoming(state, out);
    }

    return out;
  }

  function update(state, t) {
    if (state.mode !== 'director') return;

    if (epoch !== state.epoch || t < previousTime - 0.5) {
      reset(state.epoch);
    }

    previousTime = t;

    while (cursor < FOREGROUND.length && FOREGROUND[cursor].at <= t) {
      const formation = FOREGROUND[cursor++];

      if (state.stage !== formation.stage ||
        state.phase !== 'stage' ||
        state.enemies.length >= formation.limit) continue;

      const count = Math.min(
        formation.members.length,
        formation.limit - state.enemies.length
      );

      if (count <= 0) continue;

      const enemies = spawnFormation(state, {
        ...formation,
        members: formation.members.slice(0, count),
        seed: hash32(`${GAME.directorSeed}:${formation.id}`)
      });

      spawned += enemies.length;
      passes++;
    }

    if (state.phase === 'boss' && state.boss.active && !bossSeen) {
      bossSeen = true;

      // The exhibition encounter takes place in the foreground orbital
      // dock, not at the distant edge of the normal player's arena.
      // The simulation, receiver sockets, projectiles and camera all use
      // this same position.
      state.boss.homeX = 1.89;
      state.boss.homeY = 0.19;
      state.boss.startX = 4.81;
      state.boss.startY = -2.57;

      state.boss.x = state.boss.px = state.boss.prevX =
        state.boss.startX;

      state.boss.y = state.boss.py = state.boss.prevY =
        state.boss.startY;

      for (const part of state.boss.parts) {
        part.x = part.px = part.prevX = state.boss.x + part.ox;
        part.y = part.py = part.prevY = state.boss.y + part.oy;
      }
    }
  }

  return {
    reset,
    command,
    update,

    getMetrics() {
      return {
        epoch,
        cursor,
        passes,
        spawned,
        specialRequested: requestedSpecial,
        fetchRequested: requestedFetch,
        bossSeen
      };
    }
  };
}