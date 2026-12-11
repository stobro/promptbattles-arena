import {
  TAU,
  HALF_PI,
  clamp,
  saturate,
  lerp,
  smoothstep,
  smootherstep,
  wrap,
  angleDelta,
  lerpAngle,
  rotate,
  hash32
} from '../core/math.js';

import {
  HERO,
  SUIT,
  RENDER
} from '../data/tuning.js';

import {
  SurfaceCache,
  createLayer
} from './surface.js';

import {
  linear,
  radial,
  ellipsePath,
  bezierPath,
  paintPath,
  softShadow,
  glow
} from './materials.js';

import {
  ArmorPainter,
  getSuitBounds
} from './hero-armor.js';

import {
  PortraitPainter,
  getExpression
} from './hero-portrait.js';

// The skeleton is expressed in a right-facing, foot-anchored coordinate
// system. Its local height is independent of CSS pixels and device DPR.
// The final compositor performs the world-space translation, uniform scale
// and facing reflection exactly once.

const PREFIX = 'vern:hero:';

const DESIGN_HEIGHT = 198;
const DEFAULT_HEIGHT = HERO.visualHeight ??
  HERO.renderHeight ??
  HERO.height ??
  DESIGN_HEIGHT;

const PROPORTIONS = Object.freeze({
  designHeight: DESIGN_HEIGHT,
  visualHeight: DEFAULT_HEIGHT,
  thigh: 48,
  shin: 49,
  upperArm: 32,
  forearm: 32,
  shoulderRadius: 19.2,
  kneeRadius: 16,
  bootSole: 15,
  hipSpread: 14.1,
  shoulderSpread: 24.4,
  neckHeight: 79,
  headScale: 1,
  muzzleX: 25.9,
  muzzleY: -9.2
});

function freezeTree(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) {
      freezeTree(child);
    }

    Object.freeze(value);
  }

  return value;
}

// Pose keys are authored as offsets and joint targets rather than
// rotations of a straight-legged skeleton. Vern never quite straightens
// his knees, even at the apex of a jump or in his victorious pose.
export const HERO_POSES = freezeTree({
  idle: {
    pelvisX: -3.4,
    pelvisY: -89.4,
    pelvisAngle: -0.031,
    torsoX: 0,
    torsoY: -1.8,
    torsoAngle: 0.085,
    headX: 6.7,
    headY: -78.9,
    headAngle: -0.041,
    headTurn: 0.12,
    nearFootX: -38,
    nearFootY: -15,
    nearFootAngle: -0.029,
    farFootX: 39,
    farFootY: -15,
    farFootAngle: 0.024,
    nearHipX: -14.1,
    farHipX: 14.2,
    nearKneeBend: -0.86,
    farKneeBend: 1,
    nearShoulderX: -24.5,
    nearShoulderY: -43.1,
    farShoulderX: 23.7,
    farShoulderY: -44.9,
    freeHandX: -10.7,
    freeHandY: -16.5,
    freeHandAngle: -0.64,
    gripReach: 43,
    gripLift: 0,
    aimAngle: -0.066,
    nearArmBend: -1,
    farArmBend: 1,
    shoulderRoll: -0.13,
    bootSpread: 0.13,
    compression: 0,
    lean: 0
  },

  cover: {
    pelvisX: -4.7,
    pelvisY: -88.1,
    pelvisAngle: -0.057,
    torsoX: 0.8,
    torsoY: -2,
    torsoAngle: 0.109,
    headX: 5.7,
    headY: -79.4,
    headAngle: -0.079,
    headTurn: -0.31,
    nearFootX: -52,
    nearFootY: -15,
    nearFootAngle: -0.042,
    farFootX: 44,
    farFootY: -15,
    farFootAngle: 0.016,
    nearHipX: -15.2,
    farHipX: 14.9,
    nearKneeBend: -1,
    farKneeBend: 1,
    nearShoulderX: -25.3,
    nearShoulderY: -42.7,
    farShoulderX: 23.5,
    farShoulderY: -45.7,
    freeHandX: -5.1,
    freeHandY: -17.8,
    freeHandAngle: -0.87,
    gripReach: 43.2,
    gripLift: -0.8,
    aimAngle: -0.69,
    nearArmBend: -1,
    farArmBend: 1,
    shoulderRoll: -0.19,
    bootSpread: 0.31,
    compression: 0,
    lean: 0.04
  },

  run: {
    pelvisX: -5.1,
    pelvisY: -86.2,
    pelvisAngle: -0.022,
    torsoX: 0.7,
    torsoY: -1.9,
    torsoAngle: 0.186,
    headX: 7.3,
    headY: -79.1,
    headAngle: -0.098,
    headTurn: 0.38,
    nearFootX: -25,
    nearFootY: -15,
    nearFootAngle: 0,
    farFootX: 28,
    farFootY: -15,
    farFootAngle: 0,
    nearHipX: -11.8,
    farHipX: 12.8,
    nearKneeBend: 0.83,
    farKneeBend: 1,
    nearShoulderX: -23,
    nearShoulderY: -43.8,
    farShoulderX: 24.8,
    farShoulderY: -44.1,
    freeHandX: -7,
    freeHandY: -18.2,
    freeHandAngle: -0.53,
    gripReach: 44.8,
    gripLift: 0.8,
    aimAngle: -0.025,
    nearArmBend: -1,
    farArmBend: 1,
    shoulderRoll: -0.12,
    bootSpread: 0.03,
    compression: 0.06,
    lean: 0.13
  },

  crouch: {
    pelvisX: -7.9,
    pelvisY: -57.9,
    pelvisAngle: -0.085,
    torsoX: 1.1,
    torsoY: -2.1,
    torsoAngle: 0.26,
    headX: 8.8,
    headY: -76.9,
    headAngle: -0.17,
    headTurn: 0.23,
    nearFootX: -39,
    nearFootY: -15,
    nearFootAngle: -0.016,
    farFootX: 39,
    farFootY: -15,
    farFootAngle: 0.018,
    nearHipX: -14.8,
    farHipX: 14.1,
    nearKneeBend: -0.94,
    farKneeBend: 1,
    nearShoulderX: -24.7,
    nearShoulderY: -42.8,
    farShoulderX: 23.9,
    farShoulderY: -44.8,
    freeHandX: -6,
    freeHandY: -13.6,
    freeHandAngle: -0.57,
    gripReach: 45,
    gripLift: 1.8,
    aimAngle: -0.067,
    nearArmBend: -1,
    farArmBend: 1,
    shoulderRoll: -0.238,
    bootSpread: 0.18,
    compression: 0.35,
    lean: 0.18
  },

  jump: {
    pelvisX: -1.5,
    pelvisY: -83.2,
    pelvisAngle: -0.1,
    torsoX: 0.7,
    torsoY: -1.9,
    torsoAngle: 0.132,
    headX: 6.5,
    headY: -78.3,
    headAngle: -0.081,
    headTurn: 0.31,
    nearFootX: -38,
    nearFootY: -35,
    nearFootAngle: 0.48,
    farFootX: 32,
    farFootY: -28,
    farFootAngle: -0.19,
    nearHipX: -13.7,
    farHipX: 13.9,
    nearKneeBend: 0.82,
    farKneeBend: 1,
    nearShoulderX: -24.1,
    nearShoulderY: -42.1,
    farShoulderX: 24.1,
    farShoulderY: -45.6,
    freeHandX: -28.8,
    freeHandY: -15.3,
    freeHandAngle: -0.11,
    gripReach: 42.7,
    gripLift: -0.3,
    aimAngle: -0.11,
    nearArmBend: -1,
    farArmBend: 1,
    shoulderRoll: -0.21,
    bootSpread: 0.02,
    compression: 0.12,
    lean: 0.08
  },

  land: {
    pelvisX: -5.9,
    pelvisY: -69.2,
    pelvisAngle: -0.075,
    torsoX: 0.5,
    torsoY: -0.1,
    torsoAngle: 0.24,
    headX: 7.7,
    headY: -76,
    headAngle: -0.084,
    headTurn: 0.19,
    nearFootX: -35,
    nearFootY: -15,
    nearFootAngle: -0.008,
    farFootX: 35,
    farFootY: -15,
    farFootAngle: 0.011,
    nearHipX: -14,
    farHipX: 14,
    nearKneeBend: -0.68,
    farKneeBend: 1,
    nearShoulderX: -24.1,
    nearShoulderY: -41,
    farShoulderX: 24.2,
    farShoulderY: -43.2,
    freeHandX: -13.2,
    freeHandY: -11.6,
    freeHandAngle: -0.36,
    gripReach: 41.4,
    gripLift: 4,
    aimAngle: 0.082,
    nearArmBend: -1,
    farArmBend: 1,
    shoulderRoll: -0.2,
    bootSpread: 0.16,
    compression: 0.46,
    lean: 0.19
  },

  hurt: {
    pelvisX: -9.2,
    pelvisY: -82.1,
    pelvisAngle: 0.078,
    torsoX: -1.2,
    torsoY: 0,
    torsoAngle: -0.128,
    headX: 7,
    headY: -78.8,
    headAngle: 0.136,
    headTurn: -0.18,
    nearFootX: -40,
    nearFootY: -15,
    nearFootAngle: -0.079,
    farFootX: 30,
    farFootY: -15,
    farFootAngle: 0.08,
    nearHipX: -13,
    farHipX: 13.6,
    nearKneeBend: -1,
    farKneeBend: 0.91,
    nearShoulderX: -24.6,
    nearShoulderY: -43.1,
    farShoulderX: 24.5,
    farShoulderY: -44.2,
    freeHandX: -20.4,
    freeHandY: -24.5,
    freeHandAngle: -1.1,
    gripReach: 36.8,
    gripLift: -2.5,
    aimAngle: -0.51,
    nearArmBend: -1,
    farArmBend: 1,
    shoulderRoll: -0.24,
    bootSpread: 0.19,
    compression: 0.17,
    lean: -0.14
  }
});

const POSE_KEYS = Object.freeze(Object.keys(HERO_POSES.idle));

function blendPose(a, b, amount) {
  const t = saturate(amount);

  if (t <= 0) return { ...a };
  if (t >= 1) return { ...b };

  const result = {};

  for (const key of POSE_KEYS) {
    result[key] = lerp(
      a[key] ?? HERO_POSES.idle[key],
      b[key] ?? HERO_POSES.idle[key],
      t
    );
  }

  return result;
}

function point(x, y) {
  return { x, y };
}

function offsetPoint(origin, x, y, angle = 0) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);

  return {
    x: origin.x + x * c - y * s,
    y: origin.y + x * s + y * c
  };
}

function transformOf(hero) {
  return hero?.transform ??
    hero?.position ??
    hero ??
    {};
}

function readPosition(hero, alpha = 1) {
  const transform = transformOf(hero);

  const x = transform.x ?? hero?.x ?? 0;
  const y = transform.y ?? hero?.y ?? 0;

  const px = transform.prevX ??
    transform.previousX ??
    transform.previous?.x ??
    hero?.prevX ??
    hero?.previous?.x ??
    x;

  const py = transform.prevY ??
    transform.previousY ??
    transform.previous?.y ??
    hero?.prevY ??
    hero?.previous?.y ??
    y;

  const t = saturate(alpha);

  return {
    x: lerp(px, x, t),
    y: lerp(py, y, t)
  };
}

function velocityOf(hero) {
  const transform = transformOf(hero);

  return {
    x: hero?.vx ??
      hero?.velocity?.x ??
      transform.vx ??
      transform.velocity?.x ??
      0,

    y: hero?.vy ??
      hero?.velocity?.y ??
      transform.vy ??
      transform.velocity?.y ??
      0
  };
}

function animationOf(hero) {
  const anim = hero?.animation ?? hero?.anim;

  if (typeof anim === 'string') return { state: anim };

  return anim ?? {};
}

function stateName(hero, anim) {
  if (hero?.victory || anim.victory) return 'victory';
  if (hero?.coverPose || anim.coverPose) return 'cover';

  const name = anim.state ??
    anim.name ??
    hero?.animationState ??
    hero?.state ??
    'idle';

  return typeof name === 'string'
    ? name
    : name?.name ?? 'idle';
}

function facingOf(hero) {
  const direction = hero?.facing ??
    hero?.direction ??
    hero?.transform?.facing ??
    1;

  return direction < 0 || direction === 'left' ? -1 : 1;
}

function visualScaleOf(hero) {
  if (Number.isFinite(hero?.visualScale)) {
    return Math.max(0.001, hero.visualScale);
  }

  const height = hero?.visualHeight ??
    hero?.renderHeight ??
    hero?.standingHeight ??
    DEFAULT_HEIGHT;

  if (!Number.isFinite(height) || height <= 0) return 1;

  return height / DESIGN_HEIGHT;
}

function readTime(frame) {
  return frame?.time ??
    frame?.state?.time ??
    frame?.seconds ??
    0;
}

function readQuality(frame) {
  const quality = frame?.quality?.level ??
    frame?.quality ??
    RENDER.defaultQuality ??
    3;

  return clamp(Math.round(quality), 0, 3);
}

function readAlpha(frame) {
  return saturate(frame?.alpha ?? 1);
}

function animationScalar(hero, anim, key, fallback = 0) {
  const value = anim?.[key] ?? hero?.[key];

  return Number.isFinite(value) ? value : fallback;
}

function localAimAngle(hero, anim, facing, fallback) {
  const local = anim.localAimAngle ??
    hero?.localAimAngle ??
    hero?.aim?.localAngle;

  if (Number.isFinite(local)) {
    return clamp(local, -1.43, 1.06);
  }

  const vector = hero?.aimDirection ??
    hero?.aim?.direction ??
    hero?.aim;

  if (
    Number.isFinite(vector?.x) &&
    Number.isFinite(vector?.y) &&
    Math.hypot(vector.x, vector.y) > 0.001
  ) {
    return clamp(
      Math.atan2(vector.y, Math.abs(vector.x)),
      -1.43,
      1.06
    );
  }

  const angle = anim.aimAngle ??
    hero?.aimAngle ??
    hero?.aim?.angle;

  if (!Number.isFinite(angle)) return fallback;

  if (hero?.aimSpace === 'local' || anim.aimSpace === 'local') {
    return clamp(angle, -1.43, 1.06);
  }

  // A world-space direction facing left has an angle close to +/-PI.
  // Compact angles are also accepted for controllers storing local aim.
  if (facing < 0 && Math.abs(angle) > HALF_PI) {
    return clamp(
      Math.atan2(Math.sin(angle), -Math.cos(angle)),
      -1.43,
      1.06
    );
  }

  if (Math.abs(angle) > HALF_PI) {
    return clamp(
      Math.atan2(Math.sin(angle), Math.abs(Math.cos(angle))),
      -1.43,
      1.06
    );
  }

  return clamp(angle, -1.43, 1.06);
}

function readRecoil(hero, anim) {
  const explicit = anim.recoil ?? hero?.recoil;

  if (Number.isFinite(explicit)) return saturate(explicit);

  const timeSince = hero?.timeSinceShot ??
    anim.timeSinceShot ??
    hero?.shotAge;

  if (Number.isFinite(timeSince)) {
    return 1 - smoothstep(0, 0.129, timeSince);
  }

  const timer = anim.recoilTimer ??
    hero?.recoilTimer ??
    0;

  return saturate(timer / 0.13);
}

function readFlash(hero, anim, recoil) {
  const explicit = anim.muzzleFlash ??
    hero?.muzzleFlash ??
    hero?.flashTimer;

  if (Number.isFinite(explicit)) {
    if (explicit > 0 && explicit <= 0.08) {
      return saturate(explicit / 0.055);
    }

    return saturate(explicit);
  }

  const timeSince = hero?.timeSinceShot ??
    anim.timeSinceShot ??
    hero?.shotAge;

  if (Number.isFinite(timeSince)) {
    return 1 - smoothstep(0.012, 0.061, timeSince);
  }

  return smoothstep(0.57, 1, recoil);
}

function phaseOf(hero, anim, time, alpha) {
  const current = anim.runPhase ??
    anim.stridePhase ??
    anim.phase ??
    hero?.runPhase ??
    hero?.stridePhase;

  const previous = anim.prevRunPhase ??
    anim.previousPhase ??
    hero?.prevRunPhase;

  if (Number.isFinite(current)) {
    let phase = current;

    if (Number.isFinite(previous)) {
      phase = previous + angleDelta(previous, current) * alpha;
    }

    if (anim.phaseUnits === 'cycles' || hero?.phaseUnits === 'cycles') {
      phase *= TAU;
    }

    return wrap(phase, TAU);
  }

  const distance = anim.distance ??
    hero?.distanceTravelled ??
    hero?.distanceTraveled ??
    hero?.runDistance;

  if (Number.isFinite(distance)) {
    return wrap(distance / 156 * TAU, TAU);
  }

  return wrap(time * 10.7, TAU);
}

function movementBlend(hero, anim, name, velocity) {
  const explicit = anim.runBlend ??
    anim.moveBlend ??
    hero?.runBlend;

  if (Number.isFinite(explicit)) return saturate(explicit);

  const speed = Math.abs(velocity.x);

  if (name === 'run' || name === 'running') {
    return Math.max(0.72, smoothstep(5, 135, speed));
  }

  if (name === 'walk' || name === 'crouchWalk') {
    return Math.max(0.46, smoothstep(4, 94, speed));
  }

  return smoothstep(4, 128, speed);
}

function crouchBlend(hero, anim, name) {
  const explicit = anim.crouchBlend ??
    hero?.crouchBlend ??
    anim.crouchAmount;

  if (Number.isFinite(explicit)) return saturate(explicit);

  return hero?.crouching ||
    anim.crouching ||
    name === 'crouch' ||
    name === 'crouching' ||
    name === 'crouchWalk' ||
    name === 'duck'
    ? 1
    : 0;
}

function airBlend(hero, anim, name) {
  const explicit = anim.airBlend ??
    anim.jumpBlend ??
    hero?.airBlend;

  if (Number.isFinite(explicit)) return saturate(explicit);

  const airborne = hero?.grounded === false ||
    anim.grounded === false ||
    name === 'jump' ||
    name === 'jumping' ||
    name === 'fall' ||
    name === 'falling' ||
    name === 'air';

  if (!airborne) return 0;

  const airTime = hero?.airTime ??
    anim.airTime ??
    hero?.timeInAir;

  return Number.isFinite(airTime)
    ? smoothstep(0, 0.094, airTime)
    : 1;
}

function landingBlend(hero, anim, name) {
  const explicit = anim.landBlend ??
    anim.landing ??
    hero?.landingBlend;

  if (Number.isFinite(explicit)) return saturate(explicit);

  const timer = hero?.landingTimer ??
    hero?.landTimer ??
    anim.landTimer;

  if (Number.isFinite(timer) && timer > 0) {
    const duration = HERO.landingRecovery ??
      HERO.landRecovery ??
      0.15;

    return saturate(timer / Math.max(0.001, duration));
  }

  return name === 'land' || name === 'landing' ? 0.72 : 0;
}

function hurtBlend(hero, anim, name) {
  const explicit = anim.hurtBlend ??
    hero?.hurtBlend ??
    anim.hurt;

  if (Number.isFinite(explicit)) return saturate(explicit);

  const timer = hero?.hurtTimer ??
    hero?.hitTimer ??
    hero?.stunTimer ??
    0;

  if (timer > 0) {
    return saturate(timer / (HERO.hitReaction ?? 0.21));
  }

  return name === 'hurt' ? 0.79 : 0;
}

// The plant portion translates linearly with the ground. The return
// portion is curved, lifted and slightly late, producing Vern's peculiar
// heel-first shuffle rather than a smooth athletic sprint.
function sampleFoot(phase, crouching = false) {
  const t = wrap(phase / TAU, 1);

  const plant = crouching ? 0.63 : 0.57;
  const stride = crouching ? 22.5 : 40.5;
  const lift = crouching ? 7.6 : 20.8;

  if (t < plant) {
    const u = t / plant;
    const x = lerp(stride, -stride, u);

    const heel = 1 - smoothstep(0, 0.2, u);
    const toe = smoothstep(0.78, 1, u);

    return {
      x,
      y: -(heel * 1.05 + toe * 1.13),
      rotation: -heel * 0.087 + toe * 0.17,
      plant: 1,
      lift: 0
    };
  }

  const u = (t - plant) / (1 - plant);
  const travel = smootherstep(0, 1, u);

  const x = lerp(-stride, stride, travel);

  const raised = Math.pow(
    Math.max(0, Math.sin(Math.PI * u)),
    0.84
  );

  const height = lift * raised * (1.13 - u * 0.25);

  return {
    x,
    y: -height - lerp(1.13, 1.05, u),
    rotation: lerp(0.17, -0.087, u) +
      Math.sin(u * TAU) * (crouching ? 0.095 : 0.218),
    plant: 0,
    lift: height
  };
}

function runningPose(phase, crouching = false) {
  const base = crouching
    ? { ...HERO_POSES.crouch }
    : { ...HERO_POSES.run };

  const near = sampleFoot(phase, crouching);
  const far = sampleFoot(phase + Math.PI, crouching);

  const stride = Math.sin(phase);
  const bounce = Math.cos(phase * 2 - 0.48);
  const sway = Math.sin(phase - 0.32);

  base.nearFootX = near.x - (crouching ? 15 : 7.4);
  base.farFootX = far.x + (crouching ? 15 : 7.9);

  base.nearFootY = -15 + near.y;
  base.farFootY = -15 + far.y;

  base.nearFootAngle = near.rotation;
  base.farFootAngle = far.rotation;

  base.pelvisX += sway * (crouching ? 1.5 : 2.6);
  base.pelvisY += bounce * (crouching ? 1.52 : 3.7);

  base.pelvisAngle += stride * (crouching ? 0.028 : 0.049);

  base.torsoAngle += Math.sin(phase + 0.26) *
    (crouching ? 0.019 : 0.032);

  base.torsoY += bounce * 0.34;

  base.headX += Math.sin(phase + 0.76) * 0.92;
  base.headY += Math.cos(phase * 2 + 0.32) *
    (crouching ? 0.47 : 0.83);

  base.headAngle += Math.sin(phase + 0.8) * 0.019;

  base.nearShoulderX += stride * 1.64;
  base.nearShoulderY += Math.cos(phase) * 0.91;

  base.farShoulderX -= stride * 1.1;
  base.farShoulderY -= Math.cos(phase) * 0.64;

  base.freeHandX += Math.sin(phase + 0.65) *
    (crouching ? 5.3 : 12.1);

  base.freeHandY += Math.cos(phase + 0.26) *
    (crouching ? 3.7 : 5.3);

  base.freeHandAngle += Math.sin(phase + 0.42) * 0.2;

  base.gripLift += Math.sin(phase * 2 + 1.5) *
    (crouching ? 0.63 : 1.16);

  base.gripReach += Math.sin(phase) * 1.45;

  base.shoulderRoll += stride * 0.058;

  if (crouching) {
    base.nearKneeBend = -0.52 + Math.sin(phase) * 0.22;
    base.farKneeBend = 0.91 + Math.cos(phase) * 0.09;
  } else {
    base.nearKneeBend = 0.76 + near.lift / 20.8 * 0.24;
    base.farKneeBend = 0.84 + far.lift / 20.8 * 0.16;
  }

  return base;
}

export function sampleHeroPose(state = 'idle', phase = 0, blend = 1) {
  const source = typeof state === 'object'
    ? state ?? {}
    : { state };

  const name = source.state ?? source.name ?? 'idle';

  const amount = typeof blend === 'number'
    ? saturate(blend)
    : 1;

  let target;

  switch (name) {
    case 'cover':
    case 'title':
    case 'victory':
      target = { ...HERO_POSES.cover };
      break;

    case 'run':
    case 'running':
    case 'walk':
      target = runningPose(phase, false);
      break;

    case 'crouchWalk':
    case 'crouch-walk':
    case 'waddle':
      target = runningPose(phase, true);
      break;

    case 'crouch':
    case 'crouching':
    case 'duck':
      target = { ...HERO_POSES.crouch };
      break;

    case 'jump':
    case 'jumping':
    case 'air':
    case 'fall':
    case 'falling':
      target = { ...HERO_POSES.jump };
      break;

    case 'land':
    case 'landing':
      target = { ...HERO_POSES.land };
      break;

    case 'hurt':
    case 'stumble':
      target = { ...HERO_POSES.hurt };
      break;

    default:
      target = { ...HERO_POSES.idle };
      break;
  }

  let result = blendPose(HERO_POSES.idle, target, amount);

  if (typeof state === 'object') {
    if (Number.isFinite(source.aimAngle)) {
      result.aimAngle = source.aimAngle;
    }

    for (const key of POSE_KEYS) {
      if (Number.isFinite(source[key])) result[key] = source[key];
    }
  }

  result.phase = phase;
  result.state = name;

  return result;
}

// Analytic two-link IK. The bend parameter ranges from -1 to +1 and
// selects a side of the root-to-end chord. Intermediate values smoothly
// transition between the wide cover stance and forward running knees.
// The requested end remains fixed, including on a moving platform.
export function solveLimb(
  root,
  end,
  lengthA,
  lengthB,
  bend = 1
) {
  const a = {
    x: root?.x ?? 0,
    y: root?.y ?? 0
  };

  const b = {
    x: end?.x ?? a.x,
    y: end?.y ?? a.y
  };

  const dx = b.x - a.x;
  const dy = b.y - a.y;

  const rawDistance = Math.hypot(dx, dy);
  const distance = Math.max(0.0001, rawDistance);

  const ax = Math.max(0.001, lengthA ?? 1);
  const bx = Math.max(0.001, lengthB ?? 1);

  const nx = rawDistance > 0.0001 ? dx / distance : 0;
  const ny = rawDistance > 0.0001 ? dy / distance : 1;

  const maximum = ax + bx;

  const stretch = Math.max(
    1,
    distance / Math.max(0.001, maximum - 0.001)
  );

  const effectiveA = ax * stretch;
  const effectiveB = bx * stretch;

  const minimum = Math.abs(effectiveA - effectiveB) + 0.0001;

  const d = clamp(
    distance,
    minimum,
    effectiveA + effectiveB - 0.0001
  );

  const along = (
    effectiveA * effectiveA -
    effectiveB * effectiveB +
    d * d
  ) / (2 * d);

  const altitude = Math.sqrt(
    Math.max(0, effectiveA * effectiveA - along * along)
  );

  const direction = clamp(
    Number.isFinite(bend) ? bend : 1,
    -1,
    1
  );

  const normal = altitude * direction;

  const centerDistance = rawDistance < minimum
    ? rawDistance * 0.5
    : along;

  const mid = {
    x: a.x + nx * centerDistance + ny * normal,
    y: a.y + ny * centerDistance - nx * normal
  };

  const angleA = Math.atan2(mid.y - a.y, mid.x - a.x);
  const angleB = Math.atan2(b.y - mid.y, b.x - mid.x);

  const upper = {
    start: a,
    end: mid,
    a,
    b: mid,
    angle: angleA,
    rotation: angleA - HALF_PI,
    length: Math.hypot(mid.x - a.x, mid.y - a.y)
  };

  const lower = {
    start: mid,
    end: b,
    a: mid,
    b,
    angle: angleB,
    rotation: angleB - HALF_PI,
    length: Math.hypot(b.x - mid.x, b.y - mid.y)
  };

  return {
    x: mid.x,
    y: mid.y,
    root: a,
    start: a,
    mid,
    joint: mid,
    end: b,
    upper,
    lower,
    segmentA: upper,
    segmentB: lower,
    lengthA: upper.length,
    lengthB: lower.length,
    angleA,
    angleB,
    distance: rawDistance,
    stretch,
    bend: direction,
    reachable:
      rawDistance <= maximum &&
      rawDistance >= Math.abs(ax - bx)
  };
}

function worldFromLocal(pose, local) {
  const scale = pose.scale ?? 1;
  const facing = pose.facing ?? 1;

  const origin = pose.position ?? {
    x: pose.x ?? 0,
    y: pose.y ?? 0
  };

  return {
    x: origin.x + local.x * scale * facing,
    y: origin.y + local.y * scale
  };
}

function makeLeg(hip, foot, bend, side, proportions) {
  const limb = solveLimb(
    hip,
    foot,
    proportions.thigh,
    proportions.shin,
    bend
  );

  const upper = limb.angleA - HALF_PI;
  const lower = limb.angleB - HALF_PI;

  const knee = {
    ...limb.mid,
    rotation: lerpAngle(upper, lower, 0.49) * 0.53,
    side
  };

  return {
    ...limb,
    hip: limb.root,
    knee,
    ankle: limb.end,
    foot,
    boot: foot,
    thigh: limb.upper,
    shin: limb.lower,
    side
  };
}

function makeArm(shoulder, hand, bend, side, proportions) {
  // Arm elbows bend toward the bottom of the illustration. A horizontal
  // right-facing reach therefore uses the opposite chord normal.
  const dx = hand.x - shoulder.x;
  const dy = hand.y - shoulder.y;

  let direction;

  if (side === 'far') {
    direction = -Math.abs(bend);
  } else {
    direction = -Math.abs(bend);

    if (dx < -3 && dy > 0) {
      direction = -1;
    }
  }

  const limb = solveLimb(
    shoulder,
    hand,
    proportions.upperArm,
    proportions.forearm,
    direction
  );

  return {
    ...limb,
    shoulder,
    elbow: {
      ...limb.mid,
      rotation: lerpAngle(
        limb.angleA - HALF_PI,
        limb.angleB - HALF_PI,
        0.5
      ),
      side
    },
    hand,
    wrist: limb.end,
    upperArm: limb.upper,
    forearm: limb.lower,
    side
  };
}

export function solveSkeleton(pose = {}, proportions = {}) {
  const p = {
    ...PROPORTIONS,
    ...proportions
  };

  const source = {
    ...HERO_POSES.idle,
    ...pose
  };

  const recoil = saturate(source.recoil ?? 0);
  const compression = saturate(source.compression ?? 0);

  const pelvis = {
    x: source.pelvisX,
    y: source.pelvisY,
    rotation: source.pelvisAngle
  };

  const torso = {
    x: pelvis.x + source.torsoX - recoil * 1.1,
    y: pelvis.y + source.torsoY,
    rotation: source.torsoAngle - recoil * 0.025
  };

  const neckOffset = offsetPoint(
    torso,
    source.headX,
    source.headY,
    torso.rotation * 0.61
  );

  const head = {
    x: neckOffset.x - recoil * 0.82,
    y: neckOffset.y + compression * 0.71,
    rotation: source.headAngle + torso.rotation * 0.27 +
      (source.headAim ?? 0),
    scale: source.headScale ?? p.headScale,
    turn: source.headTurn ?? 0,
    nod: source.headNod ?? 0
  };

  const nearHip = offsetPoint(
    pelvis,
    source.nearHipX,
    1.5,
    pelvis.rotation
  );

  const farHip = offsetPoint(
    pelvis,
    source.farHipX,
    0.8,
    pelvis.rotation
  );

  const nearFoot = {
    x: source.nearFootX,
    y: source.nearFootY,
    rotation: source.nearFootAngle,
    direction: source.nearFootDirection ?? 1,
    side: 'near'
  };

  const farFoot = {
    x: source.farFootX,
    y: source.farFootY,
    rotation: source.farFootAngle,
    direction: source.farFootDirection ?? 1,
    side: 'far'
  };

  const nearLeg = makeLeg(
    nearHip,
    nearFoot,
    source.nearKneeBend,
    'near',
    p
  );

  const farLeg = makeLeg(
    farHip,
    farFoot,
    source.farKneeBend,
    'far',
    p
  );

  const nearShoulder = {
    ...offsetPoint(
      torso,
      source.nearShoulderX,
      source.nearShoulderY,
      torso.rotation
    ),
    rotation: source.shoulderRoll + torso.rotation * 0.29,
    side: 'near'
  };

  const farShoulder = {
    ...offsetPoint(
      torso,
      source.farShoulderX,
      source.farShoulderY,
      torso.rotation
    ),
    rotation: -source.shoulderRoll * 0.27 +
      source.aimAngle * 0.16,
    side: 'far'
  };

  const freeHand = {
    ...offsetPoint(
      torso,
      source.freeHandX,
      source.freeHandY,
      torso.rotation * 0.46
    ),
    rotation: source.freeHandAngle,
    side: 'near'
  };

  const aimAngle = clamp(
    source.aimAngle - recoil * 0.073,
    -1.46,
    1.12
  );

  const cos = Math.cos(aimAngle);
  const sin = Math.sin(aimAngle);

  const reach = source.gripReach - recoil * 3.7;

  // The line from the shoulder to the muzzle is the desired shot line.
  // The grip is below that line by the bore's nine-unit vertical offset.
  const aimPivot = source.aimPivot ?? {
    x: farShoulder.x + 0.65,
    y: farShoulder.y - 0.15 + source.gripLift
  };

  let gripX = aimPivot.x + cos * reach + sin * p.muzzleY;
  let gripY = aimPivot.y + sin * reach - cos * p.muzzleY;

  if (source.gripTarget) {
    gripX = source.gripTarget.x;
    gripY = source.gripTarget.y;
  }

  const grip = {
    x: gripX,
    y: gripY,
    rotation: aimAngle,
    aimAngle,
    side: 'far',
    holding: true
  };

  const muzzle = offsetPoint(
    grip,
    p.muzzleX,
    p.muzzleY,
    aimAngle
  );

  const nearArm = makeArm(
    nearShoulder,
    freeHand,
    source.nearArmBend,
    'near',
    p
  );

  const farArm = makeArm(
    farShoulder,
    grip,
    source.farArmBend,
    'far',
    p
  );

  const skeleton = {
    ...source,
    solved: true,
    proportions: p,
    pelvis,
    torso,
    head,
    nearHip,
    farHip,
    nearFoot,
    farFoot,
    nearLeg,
    farLeg,
    legs: [farLeg, nearLeg],
    nearShoulder,
    farShoulder,
    nearArm,
    farArm,
    arms: [farArm, nearArm],
    freeHand,
    grip,
    aimPivot,
    aimAngle,
    localAimAngle: aimAngle,
    muzzle,
    aimDirection: {
      x: cos,
      y: sin
    },
    anchor: { x: 0, y: 0 }
  };

  skeleton.worldMuzzle = worldFromLocal(skeleton, muzzle);

  return skeleton;
}

export function getHeroLight(hero = {}, frame = {}) {
  const position = readPosition(hero, readAlpha(frame));

  const base = frame.heroLight ??
    frame.light ??
    frame.lighting?.hero ??
    frame.lighting ??
    {};

  let warmth = saturate(
    base.warmth ??
    base.heat ??
    0.13
  );

  let intensity = clamp(
    base.intensity ??
    base.brightness ??
    1,
    0.33,
    1.65
  );

  let ambient = clamp(base.ambient ?? 1, 0.39, 1.35);

  let color = base.color ?? '#ff9237';

  let directionX = base.directionX ?? 0.52;
  let directionY = base.directionY ?? 0.78;

  let strongest = 0;

  const actorY = position.y - visualScaleOf(hero) * 101;

  const lights = frame.lights ??
    frame.visible?.lights ??
    frame.state?.lights ??
    [];

  if (Array.isArray(lights)) {
    for (const source of lights) {
      if (!source || source.active === false) continue;
      if (source.screenSpace || source.space === 'screen') continue;

      const origin = source.position ??
        source.origin ??
        source;

      if (!Number.isFinite(origin.x) || !Number.isFinite(origin.y)) {
        continue;
      }

      const dx = origin.x - position.x;
      const dy = origin.y - actorY;

      const distance = Math.hypot(dx, dy);
      const radius = Math.max(1, source.radius ?? source.size ?? 70);

      const reach = radius * 2.5 + 45;

      if (distance >= reach) continue;

      const power = clamp(
        source.intensity ??
        source.brightness ??
        source.opacity ??
        1,
        0,
        3
      );

      const contribution = (
        1 - smoothstep(radius * 0.12, reach, distance)
      ) * power;

      intensity += contribution * 0.15;

      if (source.warm !== false && source.kind !== 'electric') {
        warmth += contribution * 0.47;
      }

      if (contribution > strongest) {
        strongest = contribution;

        directionX = dx / Math.max(1, distance);
        directionY = dy / Math.max(1, distance);

        color = source.color ?? source.glow ?? color;
      }
    }
  }

  const anim = animationOf(hero);

  const recoil = readRecoil(hero, anim);
  const muzzleFlash = readFlash(hero, anim, recoil);

  if (muzzleFlash > 0.01) {
    warmth += muzzleFlash * 0.16;
    intensity += muzzleFlash * 0.09;
  }

  const hitFlash = hero.hitFlash ??
    hero.damageFlash ??
    anim.hitFlash ??
    0;

  let flash = 0;

  if (Number.isFinite(hitFlash)) {
    flash = hitFlash > 0 && hitFlash <= 0.18
      ? saturate(hitFlash / 0.13)
      : saturate(hitFlash);
  }

  const facing = facingOf(hero);

  return {
    intensity: clamp(intensity, 0.42, 1.58),
    ambient,
    warmth: saturate(warmth),
    heat: saturate(warmth),
    color,
    rimColor: base.rimColor ?? '#d7f4ff',
    directionX: clamp(directionX * facing, -1, 1),
    directionY: clamp(directionY, -1, 1),
    flash,
    muzzleFlash,
    time: readTime(frame),
    quality: readQuality(frame)
  };
}

export function getMuzzlePoint(pose) {
  if (!pose) return { x: 0, y: 0 };

  const solved = pose.solved
    ? pose
    : solveSkeleton(pose);

  const muzzle = solved.muzzle ?? offsetPoint(
    solved.grip,
    PROPORTIONS.muzzleX,
    PROPORTIONS.muzzleY,
    solved.aimAngle
  );

  return worldFromLocal(solved, muzzle);
}

export function getHeroVisualBounds(pose) {
  if (!pose) {
    return {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
      width: 0,
      height: 0
    };
  }

  const solved = pose.solved
    ? pose
    : solveSkeleton(pose);

  const local = getSuitBounds(solved);

  const padding = solved.muzzleFlash > 0.03 ? 13 : 2;

  const a = worldFromLocal(solved, {
    x: local.left - padding,
    y: local.top - 1
  });

  const b = worldFromLocal(solved, {
    x: local.right + padding,
    y: local.bottom + 1
  });

  const left = Math.min(a.x, b.x);
  const right = Math.max(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const bottom = Math.max(a.y, b.y);

  return {
    x: left,
    y: top,
    left,
    right,
    top,
    bottom,
    width: right - left,
    height: bottom - top,
    centerX: (left + right) * 0.5,
    centerY: (top + bottom) * 0.5
  };
}

function drawElbow(ctx, elbow, side, light) {
  const far = side === 'far';

  const x = elbow.x;
  const y = elbow.y;

  ctx.save();

  ctx.translate(x, y);
  ctx.rotate(elbow.rotation ?? 0);

  const gasket = ellipsePath(0, 0, 9.2, 9.5);

  paintPath(
    ctx,
    gasket,
    radial(ctx, -3.4, -4.6, 0, 0, 0, 10.1, [
      far ? '#92b1d4' : '#b5d7ed',
      far ? '#435b86' : '#526e9d',
      '#1e3158',
      '#0d1534'
    ]),
    '#101433',
    0.9
  );

  const cap = ellipsePath(-0.5, -0.4, 7.4, 7.7);

  paintPath(
    ctx,
    cap,
    radial(ctx, -3.4, -4.3, 0, -0.6, 0, 8.5, [
      far ? '#8bc7f4' : '#ceefff',
      far ? '#306bb6' : '#398eed',
      far ? '#1a3c7e' : '#174b9c',
      '#101c51'
    ]),
    '#102452',
    0.69
  );

  const hinge = ellipsePath(-1.1, -0.5, 3.1, 3.5);

  paintPath(
    ctx,
    hinge,
    linear(ctx, -4.2, -3, 2, 2.9, [
      '#7c432c',
      '#f9c14c',
      '#fff0a1',
      '#9c5f2e'
    ]),
    '#251c39',
    0.61
  );

  paintPath(
    ctx,
    ellipsePath(-1.1, -0.5, 1.39, 1.62),
    '#24395c',
    '#f6d37b',
    0.39
  );

  const ridge = bezierPath('M-6.5 -3.6 Q-2.5 -8.9 3.3 -5.6');

  ctx.strokeStyle = '#c8edff';
  ctx.lineWidth = 0.65;
  ctx.stroke(ridge);

  if ((light.warmth ?? 0) > 0.06) {
    glow(
      ctx,
      4.3,
      4.7,
      6.3,
      light.color ?? '#ff8837',
      light.warmth * 0.19
    );
  }

  ctx.restore();
}

function groundFor(hero, frame, position) {
  const ground = hero?.groundY ??
    hero?.supportY ??
    hero?.floorY ??
    hero?.landingY;

  if (Number.isFinite(ground)) return ground;

  if (hero?.grounded !== false) return position.y;

  const terrain = frame?.terrain ??
    frame?.game?.terrain;

  if (typeof terrain?.groundAt === 'function') {
    const result = terrain.groundAt(position.x, position.y);

    if (Number.isFinite(result)) return result;

    const y = result?.top ?? result?.y;

    if (Number.isFinite(y)) return y;
  }

  const camera = frame?.camera;

  return camera?.groundY ??
    camera?.floorY ??
    camera?.gridY ??
    position.y;
}

function heroVisible(hero) {
  return Boolean(
    hero &&
    hero.visible !== false &&
    hero.hidden !== true &&
    hero.removed !== true
  );
}

export class HeroRenderer {
  constructor(cache = new SurfaceCache()) {
    this.cache = cache;

    this.armor = new ArmorPainter(cache);
    this.portrait = new PortraitPainter(cache);

    this._prefix = PREFIX;
    this._revision = 0;

    this._lastPose = null;
    this._lastHero = null;
    this._lastTime = -Infinity;
    this._lastAlpha = -1;

    this._proportions = {
      ...PROPORTIONS
    };
  }

  buildPose(hero = {}, time = 0, alpha = 1) {
    alpha = saturate(alpha);

    const position = readPosition(hero, alpha);
    const anim = animationOf(hero);
    const velocity = velocityOf(hero);

    const name = stateName(hero, anim);
    const facing = facingOf(hero);
    const scale = visualScaleOf(hero);

    const cover = Boolean(
      hero.coverPose ||
      anim.coverPose ||
      name === 'cover' ||
      name === 'title'
    );

    const victory = Boolean(
      hero.victory ||
      anim.victory ||
      name === 'victory'
    );

    const phase = phaseOf(hero, anim, time, alpha);

    const run = cover || victory
      ? 0
      : movementBlend(hero, anim, name, velocity);

    const crouch = cover || victory
      ? 0
      : crouchBlend(hero, anim, name);

    const air = cover || victory
      ? 0
      : airBlend(hero, anim, name);

    const landing = cover || victory
      ? 0
      : landingBlend(hero, anim, name);

    const hurt = cover || victory
      ? 0
      : hurtBlend(hero, anim, name);

    const recoil = cover || victory
      ? 0
      : readRecoil(hero, anim);

    const muzzleFlash = cover || victory
      ? 0
      : readFlash(hero, anim, recoil);

    const firing = Boolean(
      hero.firing ||
      hero.shooting ||
      anim.firing ||
      recoil > 0.03 ||
      name === 'shoot' ||
      name === 'fire'
    );

    let key;

    if (cover || victory) {
      key = { ...HERO_POSES.cover };
    } else {
      const running = runningPose(phase, false);
      const crawling = runningPose(phase, true);

      const upright = blendPose(
        HERO_POSES.idle,
        running,
        run
      );

      const low = blendPose(
        HERO_POSES.crouch,
        crawling,
        run
      );

      key = blendPose(upright, low, crouch);

      if (air > 0) {
        const jump = { ...HERO_POSES.jump };

        const verticalSpeed = clamp(
          velocity.y / 690,
          -1,
          1
        );

        const rising = saturate(-verticalSpeed);
        const falling = saturate(verticalSpeed);

        const apex = 1 - Math.abs(verticalSpeed);

        jump.pelvisY += falling * 2.6;
        jump.torsoAngle += rising * 0.044 - falling * 0.062;

        jump.headAngle -= rising * 0.045;
        jump.headAngle += falling * 0.035;

        jump.nearFootX -= rising * 8.2;
        jump.nearFootX += falling * 3.5;

        jump.farFootX += rising * 4.8;
        jump.farFootX += falling * 7.7;

        jump.nearFootY -= rising * 8.6 + apex * 7.1;
        jump.farFootY -= apex * 10.6;
        jump.farFootY += falling * 7.6;

        jump.nearFootAngle += rising * 0.16;
        jump.farFootAngle -= falling * 0.1;

        jump.freeHandX -= rising * 8.5;
        jump.freeHandY -= apex * 4.9;

        jump.gripLift += falling * 2.5;

        key = blendPose(key, jump, air);
      }

      if (landing > 0) {
        const compression = landing * (1 - crouch * 0.63);

        key = blendPose(
          key,
          HERO_POSES.land,
          compression
        );
      }

      if (hurt > 0) {
        const stagger = {
          ...HERO_POSES.hurt,
          nearFootX: key.nearFootX,
          nearFootY: key.nearFootY,
          farFootX: key.farFootX,
          farFootY: key.farFootY
        };

        key = blendPose(key, stagger, hurt * 0.87);
      }
    }

    const breathPhase = time * (cover ? 1.86 : 2.37) +
      ((hero.seed ?? 0x1987) & 127) * 0.019;

    const breath = Math.sin(breathPhase);
    const exhale = Math.sin(breathPhase + 0.72);

    const breathStrength = (1 - run * 0.69) *
      (1 - air * 0.67) *
      (1 - hurt * 0.66);

    key.torsoY -= breath * breathStrength * 0.81;

    key.torsoAngle += exhale * breathStrength * 0.007;

    key.headY += breath * breathStrength * 0.39;
    key.headAngle += Math.sin(breathPhase * 0.69) *
      breathStrength * 0.012;

    key.freeHandY += exhale * breathStrength * 0.59;

    key.nearShoulderY += Math.sin(breathPhase + 0.48) *
      breathStrength * 0.42;

    key.farShoulderY += Math.sin(breathPhase + 0.65) *
      breathStrength * 0.33;

    if (cover || victory) {
      const hold = Math.sin(time * 1.16 + 0.33);
      const wobble = Math.sin(time * 2.42 + 0.71);

      key.aimAngle += hold * 0.022 + wobble * 0.007;
      key.gripReach += Math.sin(time * 1.69) * 0.43;
      key.gripLift += wobble * 0.53;

      key.pelvisX += hold * 0.49;
      key.torsoAngle += hold * 0.009;

      if (victory) {
        key.aimAngle -= 0.072;
        key.headAngle -= 0.036;
        key.headY -= 0.74;
        key.freeHandY += 0.89;
        key.torsoAngle -= 0.021;
      }
    } else {
      const rawAim = localAimAngle(
        hero,
        anim,
        facing,
        key.aimAngle
      );

      const aiming = Number.isFinite(hero.aimAngle) ||
        Number.isFinite(anim.aimAngle) ||
        Number.isFinite(hero.localAimAngle) ||
        Boolean(hero.aimDirection) ||
        Boolean(hero.aim) ||
        firing;

      if (aiming) {
        key.aimAngle = rawAim;

        // A raised wrist is accompanied by a small lift of the shoulder;
        // the rest of Vern remains stubbornly crouched.
        const upward = saturate(-Math.sin(rawAim));

        key.farShoulderY -= upward * 3.6;
        key.farShoulderX += upward * 3.4;

        key.gripReach -= upward * 1.7;

        key.headAim = clamp(rawAim * 0.115, -0.139, 0.076);
        key.headTurn += upward * 0.19;

        if (rawAim < -0.98) {
          key.farShoulderX += smoothstep(-0.98, -1.43, rawAim) * 4.6;
        }
      }

      if (firing) {
        key.freeHandX += 2.1;
        key.freeHandY -= 1.7;

        key.torsoAngle -= recoil * 0.023;
        key.headAngle -= recoil * 0.017;

        key.farShoulderX -= recoil * 1.6;
        key.farShoulderY += recoil * 0.7;
      }
    }

    const explicitHeadScale = hero.headScale ??
      anim.headScale ??
      this._proportions.headScale;

    const state = {
      ...key,
      x: position.x,
      y: position.y,
      position,
      velocity,
      facing,
      scale,
      state: name,
      time,
      alpha,
      phase,
      runBlend: run,
      crouchBlend: crouch,
      airBlend: air,
      hurtBlend: hurt,
      landing,
      recoil,
      muzzleFlash,
      firing,
      coverPose: cover,
      victory,
      headScale: explicitHeadScale,
      headNod: breath * breathStrength * 0.42,
      seed: hero.seed ?? 0x1987,
      groundY: hero.groundY ?? hero.supportY ?? position.y,
      grounded: hero.grounded ?? air < 0.01,
      opacity: saturate(hero.opacity ?? 1),
      nearFootDirection: 1,
      farFootDirection: 1
    };

    // Title and ordinary play share the same rig. The title simply turns
    // the trailing boot out more and permits a larger presentation scale.
    if (cover || victory) {
      state.nearFootAngle -= 0.045;
      state.farFootAngle += 0.025;
    }

    if (hero.poseOverrides) {
      for (const [key, value] of Object.entries(hero.poseOverrides)) {
        if (Number.isFinite(value) && key in state) {
          state[key] = value;
        }
      }
    }

    const pose = solveSkeleton(
      state,
      this._proportions
    );

    pose.expression = getExpression(
      {
        ...hero,
        animation: {
          ...anim,
          state: name,
          runBlend: run,
          crouchBlend: crouch,
          landing,
          hurtBlend: hurt,
          recoil,
          coverPose: cover,
          victory,
          aimAngle: pose.aimAngle
        },
        localAimAngle: pose.aimAngle
      },
      time
    );

    pose.bounds = getHeroVisualBounds(pose);

    return pose;
  }

  _poseFor(hero, frame) {
    const time = readTime(frame);
    const alpha = readAlpha(frame);

    if (
      this._lastHero === hero &&
      this._lastTime === time &&
      this._lastAlpha === alpha &&
      this._lastPose
    ) {
      return this._lastPose;
    }

    const pose = this.buildPose(hero, time, alpha);

    this._lastHero = hero;
    this._lastTime = time;
    this._lastAlpha = alpha;
    this._lastPose = pose;

    return pose;
  }

  draw(ctx, frame, hero) {
    if (!heroVisible(hero)) return null;

    const pose = this._poseFor(hero, frame);
    const light = getHeroLight(hero, frame);

    const appearance = {
      expression: pose.expression,
      opacity: pose.opacity,
      invulnerable: (
        hero.invulnerable ??
        hero.invulnerability ??
        hero.invulnerableTime ??
        0
      ) > 0,
      coverPose: pose.coverPose,
      victory: pose.victory,
      quality: readQuality(frame),
      time: pose.time
    };

    ctx.save();

    ctx.translate(pose.position.x, pose.position.y);
    ctx.scale(pose.scale * pose.facing, pose.scale);

    this.drawPose(ctx, pose, appearance, light);

    ctx.restore();

    return pose;
  }

  drawPortraitPose(ctx, frame, hero = {}, placement = {}) {
    const time = readTime(frame);

    const source = {
      ...hero,
      x: 0,
      y: 0,
      prevX: 0,
      prevY: 0,
      transform: {
        x: 0,
        y: 0,
        prevX: 0,
        prevY: 0
      },
      facing: placement.facing ?? hero.facing ?? 1,
      grounded: true,
      coverPose: true,
      victory: placement.victory ?? hero.victory ?? false,
      visualScale: 1,
      animation: {
        ...animationOf(hero),
        state: placement.victory || hero.victory ? 'victory' : 'cover',
        coverPose: true,
        victory: placement.victory ?? hero.victory ?? false,
        runBlend: 0,
        crouchBlend: 0,
        airBlend: 0,
        hurtBlend: 0,
        recoil: 0,
        muzzleFlash: 0
      }
    };

    const pose = this.buildPose(source, time, 1);

    const viewport = frame?.viewport ??
      frame?.camera?.viewport ??
      {};

    const x = placement.x ??
      placement.centerX ??
      (viewport.width ?? 800) * 0.58;

    const y = placement.y ??
      placement.bottom ??
      placement.feetY ??
      (viewport.height ?? 600) * 0.88;

    let scale = placement.scale;

    if (!Number.isFinite(scale)) {
      const height = placement.height ??
        placement.targetHeight ??
        (viewport.height ?? 600) * 0.69;

      scale = height / DESIGN_HEIGHT;
    }

    if (Number.isFinite(placement.width)) {
      const intrinsic = getSuitBounds(pose);

      scale = Math.min(scale, placement.width / intrinsic.width);
    }

    const facing = placement.facing ??
      source.facing ??
      1;

    const light = {
      ...getHeroLight(hero, frame),
      intensity: 1.11,
      ambient: 1.035,
      warmth: clamp(
        placement.warmth ??
        frame?.heroLight?.warmth ??
        0.37,
        0,
        1
      ),
      color: placement.lightColor ?? '#ff9132',
      directionX: placement.lightDirection ?? 0.71,
      quality: readQuality(frame),
      ...placement.light
    };

    pose.position = { x, y };
    pose.x = x;
    pose.y = y;
    pose.scale = scale;
    pose.facing = facing < 0 ? -1 : 1;
    pose.bounds = getHeroVisualBounds(pose);
    pose.worldMuzzle = getMuzzlePoint(pose);

    ctx.save();

    ctx.translate(x, y);

    if (placement.rotation) {
      ctx.rotate(placement.rotation);
    }

    ctx.scale(scale * pose.facing, scale);
    ctx.globalAlpha *= saturate(placement.opacity ?? 1);

    if (placement.shadow !== false) {
      softShadow(ctx, 0, 1.4, 83, 9.8, 0.67);
      softShadow(ctx, -48, 0.4, 28, 4.5, 0.72);
      softShadow(ctx, 47, 0.5, 28, 4.7, 0.67);
    }

    this.drawPose(
      ctx,
      pose,
      {
        expression: pose.expression,
        coverPose: true,
        victory: pose.victory,
        quality: light.quality,
        time,
        opacity: 1,
        portrait: true
      },
      light
    );

    ctx.restore();

    return pose;
  }

  drawShadow(ctx, frame, hero) {
    if (!heroVisible(hero)) return;

    const pose = this._poseFor(hero, frame);

    const ground = groundFor(
      hero,
      frame,
      pose.position
    );

    const elevation = Math.max(
      0,
      ground - pose.position.y
    );

    const scale = pose.scale;
    const normalized = elevation / Math.max(1, 185 * scale);
    const strength = 1 / (1 + normalized * 2.4);

    const spread = 1 + Math.min(0.38, normalized * 0.31);

    ctx.save();

    ctx.translate(pose.position.x, ground);

    ctx.scale(scale * pose.facing, scale);

    ctx.globalAlpha *= pose.opacity;

    softShadow(
      ctx,
      1.8 + elevation * 0.027,
      2.8,
      (64 + pose.crouchBlend * 8) * spread,
      (8.6 + pose.crouchBlend * 1.6) * spread,
      0.55 * strength
    );

    softShadow(
      ctx,
      13.5,
      3.7,
      78 * spread,
      5.9 * spread,
      0.31 * strength
    );

    if (elevation < 24 * scale) {
      const near = pose.nearFoot;
      const far = pose.farFoot;

      for (const foot of [near, far]) {
        const distanceFromFloor = Math.max(
          0,
          -foot.y - PROPORTIONS.bootSole
        );

        const contact = 1 - smoothstep(0, 25, distanceFromFloor);

        if (contact <= 0.01) continue;

        softShadow(
          ctx,
          foot.x + 4.8,
          0.63,
          24.5,
          3.8,
          contact * strength * 0.72
        );
      }
    }

    ctx.restore();
  }

  drawReflection(ctx, frame, hero) {
    if (!heroVisible(hero)) return;

    const quality = readQuality(frame);

    if (quality < 1) return;

    const pose = this._poseFor(hero, frame);
    const ground = groundFor(hero, frame, pose.position);

    const elevation = Math.max(0, ground - pose.position.y);
    const scale = pose.scale;

    if (elevation > 177 * scale) return;

    const strength = (
      1 - smoothstep(0, 177 * scale, elevation)
    ) * (RENDER.reflectionOpacity ?? 0.27);

    if (strength <= 0.006) return;

    const time = readTime(frame);

    ctx.save();

    ctx.translate(
      pose.position.x,
      ground + 1.35 * scale
    );

    ctx.scale(pose.facing * scale, scale);

    const height = 69 + pose.crouchBlend * 7;
    const shimmer = Math.sin(time * 3.1) * 0.72;

    ctx.beginPath();
    ctx.rect(-105, 0, 220, height + 5);
    ctx.clip();

    ctx.globalAlpha *= strength * pose.opacity;

    for (const leg of [pose.farLeg, pose.nearLeg]) {
      const foot = leg.foot;
      const knee = leg.knee;

      const contact = 1 - smoothstep(
        0,
        62,
        Math.max(0, -foot.y - 15)
      );

      const x = foot.x + 5.8;

      const bootReflection = new Path2D();

      bootReflection.moveTo(x - 20, 0);

      bootReflection.bezierCurveTo(
        x - 21 + shimmer,
        7,
        x - 14,
        13,
        knee.x - 12,
        24
      );

      bootReflection.quadraticCurveTo(
        knee.x - 5.7,
        32,
        knee.x + 10,
        38
      );

      bootReflection.quadraticCurveTo(
        x + 17 + shimmer,
        17,
        x + 22,
        0
      );

      bootReflection.closePath();

      ctx.save();

      ctx.globalAlpha *= 0.53 + contact * 0.44;

      paintPath(
        ctx,
        bootReflection,
        linear(ctx, 0, 0, 0, 41, [
          [0, '#4988d6b8'],
          [0.26, '#2555b291'],
          [0.58, '#27398c4c'],
          [1, '#36246c00']
        ])
      );

      ctx.restore();

      const stripe = new Path2D();

      stripe.moveTo(x - 11, 3.7);
      stripe.quadraticCurveTo(x + shimmer, 5.7, x + 14, 3.8);

      ctx.strokeStyle = '#70b7ff9c';
      ctx.lineWidth = 1.14;
      ctx.stroke(stripe);
    }

    const body = new Path2D();

    body.moveTo(-31, 16);

    body.bezierCurveTo(
      -35 + shimmer,
      28,
      -20,
      42,
      -24,
      height
    );

    body.lineTo(33, height);

    body.bezierCurveTo(
      27,
      44,
      42 + shimmer,
      27,
      32,
      15
    );

    body.closePath();

    paintPath(
      ctx,
      body,
      linear(ctx, 0, 14, 0, height, [
        [0, '#ef9f2800'],
        [0.24, '#ffc04952'],
        [0.53, '#ed79283d'],
        [1, '#f77a2300']
      ])
    );

    if (quality >= 2) {
      ctx.globalCompositeOperation = 'lighter';

      for (let i = 0; i < 9; i++) {
        const y = 3.7 + i * 5.31;
        const offset = Math.sin(i * 1.49 + time * 2.1) * 3.7;
        const radius = 35 + Math.sin(i * 2.38) * 10;

        ctx.fillStyle = linear(
          ctx,
          -radius + offset,
          y,
          radius + offset,
          y,
          [
            [0, '#719fff00'],
            [0.35, i % 3 === 0 ? '#ffb03447' : '#538cff41'],
            [0.66, i % 3 === 1 ? '#ffb14435' : '#638dff32'],
            [1, '#709aff00']
          ]
        );

        ctx.fillRect(-radius + offset, y, radius * 2, 0.69);
      }
    }

    ctx.restore();
  }

  drawPose(ctx, pose, appearance = {}, light = {}) {
    if (!pose) return null;

    const rig = pose.solved
      ? pose
      : solveSkeleton(pose, this._proportions);

    const quality = clamp(
      Math.round(
        appearance.quality ??
        light.quality ??
        RENDER.defaultQuality ??
        3
      ),
      0,
      3
    );

    const illumination = {
      intensity: 1,
      ambient: 1,
      warmth: 0.12,
      flash: 0,
      color: '#ff9237',
      directionX: 0.55,
      directionY: 0.82,
      ...light,
      quality
    };

    const nearLight = illumination;

    const farLight = {
      ...illumination,
      ambient: clamp(
        (illumination.ambient ?? 1) * 0.92,
        0.37,
        1.21
      ),
      warmth: (illumination.warmth ?? 0) * 0.92,
      intensity: (illumination.intensity ?? 1) * 0.93
    };

    const expression = appearance.expression ??
      rig.expression ??
      getExpression(rig, rig.time ?? 0);

    const armor = this.armor;
    const portrait = this.portrait;

    ctx.save();

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    ctx.globalAlpha *= saturate(appearance.opacity ?? 1);

    if (appearance.invulnerable && !appearance.coverPose) {
      const time = appearance.time ?? rig.time ?? 0;

      // A faint alternating cobalt reflection communicates recovery
      // without making Vern disappear from the director's composition.
      const pulse = Math.pow(
        Math.max(0, Math.sin(time * 27.4)),
        2
      );

      illumination.flash = Math.max(
        illumination.flash ?? 0,
        pulse * 0.15
      );

      farLight.flash = illumination.flash * 0.85;
    }

    // The order is deliberately asymmetric. The pistol arm belongs to
    // the far shoulder, while the elbow of the free arm crosses the near
    // side of the breastplate. The helmet always rests above the collar.

    armor.drawBackpack(ctx, rig, farLight);

    this._drawLeg(ctx, rig.farLeg, farLight);

    armor.drawUpperArm(
      ctx,
      rig.farArm.upperArm,
      'far',
      farLight
    );

    drawElbow(
      ctx,
      rig.farArm.elbow,
      'far',
      farLight
    );

    armor.drawShoulder(
      ctx,
      rig.farShoulder,
      'far',
      farLight
    );

    this._drawLeg(ctx, rig.nearLeg, nearLight);

    armor.drawWaist(ctx, rig, nearLight);

    armor.drawTorso(ctx, rig, nearLight);
    armor.drawSuitSeams(ctx, rig, nearLight);

    // A small contact shade beneath the neck joins the separately
    // articulated head to the gold pressure shell.
    if (quality >= 1) {
      ctx.save();

      ctx.translate(rig.torso.x, rig.torso.y);
      ctx.rotate(rig.torso.rotation);

      softShadow(ctx, 4.4, -49.4, 16.7, 4.75, 0.38);

      ctx.restore();
    }

    portrait.drawHead(
      ctx,
      rig.head,
      expression,
      nearLight
    );

    armor.drawForearm(
      ctx,
      rig.farArm.forearm,
      'far',
      {
        ...nearLight,
        warmth: saturate(
          nearLight.warmth +
          (rig.muzzleFlash ?? 0) * 0.25
        )
      }
    );

    // Draw the small service sidearm before the fingers. The grip is
    // physically enclosed by the glove rather than perched above it.
    armor.drawSidearm(
      ctx,
      rig.grip,
      rig,
      nearLight
    );

    armor.drawGauntlet(
      ctx,
      rig.grip,
      true,
      nearLight
    );

    armor.drawUpperArm(
      ctx,
      rig.nearArm.upperArm,
      'near',
      nearLight
    );

    drawElbow(
      ctx,
      rig.nearArm.elbow,
      'near',
      nearLight
    );

    armor.drawShoulder(
      ctx,
      rig.nearShoulder,
      'near',
      nearLight
    );

    armor.drawForearm(
      ctx,
      rig.nearArm.forearm,
      'near',
      nearLight
    );

    armor.drawGauntlet(
      ctx,
      rig.freeHand,
      false,
      nearLight
    );

    if (quality >= 2 && (rig.muzzleFlash ?? 0) > 0.02) {
      const flash = rig.muzzleFlash;
      const muzzle = rig.muzzle;

      glow(
        ctx,
        muzzle.x,
        muzzle.y,
        16.2,
        '#ff9f24',
        flash * 0.24
      );

      glow(
        ctx,
        rig.grip.x,
        rig.grip.y - 4.8,
        16,
        '#ffb333',
        flash * 0.21
      );
    }

    ctx.restore();

    return rig;
  }

  _drawLeg(ctx, leg, light) {
    const armor = this.armor;

    armor.drawThigh(ctx, leg.thigh, leg.side, light);

    // The boot is placed before the shin so its upper seal disappears
    // inside the taper of the heavy blue greave.
    armor.drawBoot(ctx, leg.boot, leg.side, light);

    armor.drawShin(ctx, leg.shin, leg.side, light);
    armor.drawKnee(ctx, leg.knee, leg.side, light);
  }

  invalidate() {
    this.cache.invalidate(this._prefix);

    this.armor.invalidate();
    this.portrait.invalidate();

    this._lastPose = null;
    this._lastHero = null;
    this._lastTime = -Infinity;
    this._lastAlpha = -1;

    this._revision++;

    return this;
  }
}