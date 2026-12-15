// Three staggered, independently maneuvering collection lines.
// Coordinates are in the same flight plane as every normal encounter.
// No synthetic targets or non-colliding duplicate ships are used.

const member = (
  type, x, y, targetX, targetY, entryDuration, extra = {}
) => ({
  type,
  x,
  y,
  targetX,
  targetY,
  entryDuration,
  holdDuration: 4.7,
  fireDelay: 2.61,
  amplitude: 0.17,
  frequency: 1.19,
  ...extra
});

export const EXCHANGE_PERFORMANCE = [
  {
    id: 'exchange:advance',
    time: 0,
    members: [
      member('needle', 3.87, 0.31, 1.23, 0.14, 0.49, {
        holdDuration: 0.57,
        fireDelay: 0.73
      }),
      member('needle', 4.43, 1.07, 1.77, 0.97, 0.63, {
        holdDuration: 0.69,
        fireDelay: 0.83
      }),
      member('needle', 4.53, -1.07, 1.79, -0.93, 0.71, {
        holdDuration: 0.63,
        fireDelay: 0.87
      }),
      member('clasp', 5.13, 1.93, 2.61, 1.77, 0.91, {
        holdDuration: 0.93
      }),
      member('bell', 5.29, -1.97, 2.91, -1.77, 0.87, {
        fireDelay: 0.91
      })
    ]
  },
  {
    id: 'exchange:outer-receivers',
    time: 0.89,
    members: [
      member('crown', 5.17, 1.91, 3.81, 1.74, 0.73, {
        fireDelay: 1.23,
        amplitude: 0.24
      }),
      member('crown', 5.17, -1.93, 3.91, -1.69, 0.79, {
        fireDelay: 1.61,
        amplitude: 0.23
      }),
      member('ledger', 4.81, 0.79, 3.09, 0.73, 0.81),
      member('ledger', 4.83, -0.79, 3.13, -0.73, 0.79)
    ]
  },
  {
    id: 'exchange:the-staff',
    time: 1.61,
    members: [
      member('suture', 4.71, 1.13, 1.41, 0.89, 0.71, {
        side: 1,
        fireDelay: 3.1
      }),
      member('suture', 4.71, -1.13, 1.41, -0.89, 0.71, {
        side: -1,
        fireDelay: 3.1
      }),
      member('bell', 5.1, 2.37, 2.39, 2.01, 0.87),
      member('bell', 5.1, -2.37, 2.39, -2.01, 0.87)
    ]
  },
  {
    id: 'exchange:final-notice',
    time: 2.17,
    members: [
      member('clasp', 2.73, 1.89, 0.71, 1.67, 0.57),
      member('clasp', 2.73, -1.89, 0.71, -1.67, 0.57),
      member('needle', 4.51, 0.27, 2.39, 0.11, 0.54, {
        holdDuration: 3.31
      }),
      member('crown', 5.31, 0.09, 4.49, 0.07, 0.67, {
        fireDelay: 2.31
      })
    ]
  }
];

export function createExchangeController(spawnFormation) {
  let cursor = 0;
  let active = false;
  let completed = false;
  let lastTime = 0;

  function reset() {
    cursor = 0;
    active = true;
    completed = false;
    lastTime = 0;
  }

  function update(state) {
    if (!active) reset();

    const t = state.stageElapsed ?? 0;

    if (t < lastTime - 0.001) reset();

    lastTime = t;

    while (cursor < EXCHANGE_PERFORMANCE.length &&
      EXCHANGE_PERFORMANCE[cursor].time <= t + 0.00001) {
      const wave = EXCHANGE_PERFORMANCE[cursor++];

      state.waveIndex = cursor;
      spawnFormation(state, wave);
    }

    state.wavesRemaining = EXCHANGE_PERFORMANCE.length - cursor;
    completed = cursor === EXCHANGE_PERFORMANCE.length;
    state.encounterComplete = completed;
  }

  return {
    reset,
    update,

    leave() {
      active = false;
      cursor = 0;
      lastTime = 0;
      completed = false;
    },

    get cursor() { return cursor; },
    get complete() { return completed; },
    getRemaining() {
      return EXCHANGE_PERFORMANCE.length - cursor;
    }
  };
}