// Everything Len's body does.
//
// A clip is a function that fills a pose: where hips, feet and hands are, how the back is
// bent, where the face points. Poses are blended as numbers and only then turned into joint
// angles by two-bone IK, so limbs stay attached and soles stay on the floor in every blend.
//
// SPACE
//   All positions are in the space of model.root: +x forwards, +y up, +z his right.
//   Pitch > 0 leans forwards or looks down, yaw > 0 turns to his left, roll > 0 to his right.
//   Foot pitch > 0 lifts the toes. Foot height is that of the lowest point of the sole.
//
// TWO WAYS TO USE IT
//   Playing    setState({ mode: 'ground' | 'air' | 'climb' | 'slide' | 'hurt' | 'special', ... })
//              The clip follows from the state. play() is then only a wish for somebody who
//              stands around, such as 'neckRub'. The animator turns the root: 30 degrees
//              towards the camera, and through the camera side when he changes direction.
//   Scripted   setState({ mode: 'scripted' }), the state at the start. play() decides alone,
//              and the rotation of the root belongs to the scene while autoTurn is false.
//
// setState fields: vx, vy, onGround, facing (1 | -1), aimX, aimY (direction of the shot in the
// world), firing, climbPhase (metres climbed / CLIMB_CYCLE), phone, slope.
//
// Sitting clips: the root stands on the floor right below the seat. play() takes
// { seat, footRest } in metres above the root. After getUp he stands GET_UP_REACH in front of
// the root. One-shot clips go over into idle by themselves.
//
// helmetOn: his hands hold the helmet from 0.25 s and have pulled it down at 0.5 s.

import * as THREE from 'three';
import { Spring, TAU, clamp, lerp, smoothstep, damp } from '../core/math.js';
import { HERO } from '../data/tuning.js';

export const CLIMB_CYCLE = 1.16;          // metres for one full hand-over-hand cycle
export const SPECIAL_TIMING = Object.freeze({ crack: 0.55, end: 1.35 });
export const GET_UP_REACH = 0.36;

const VIEW = 0.52;                        // turned towards the camera
const CLIMB_VIEW = 1.15;                  // turned towards the ladder
const CLIMB_AIM_VIEW = 0.35;              // less so while he shoots from it
const AIM_HOLD = 0.55;                    // seconds the pistol stays up after a shot
const STAND = 0.79;                       // height of the hips in the half-crouch

// ================================================================ pose layout
const HX = 0;
const HY = 1;
const HZ = 2;
const HP = 3;                             // hips: pitch, yaw, roll
const HW = 4;
const HR = 5;
const SP = 6;                             // spine
const SW = 7;
const SR = 8;
const CP = 9;                             // chest
const CW = 10;
const CR = 11;
const GP = 12;                            // face, absolute: it stays level when the back bends
const GW = 13;
const GR = 14;
const FOOT = { L: 15, R: 21 };            // x y z pitch yaw knee-out
const HAND = { L: 27, R: 40 };            // wrist x y z, elbow x y z, fingers x y z, thumb x y z, weight
const HAND_SIZE = 13;
const POSE_SIZE = 53;
const SIDE = { L: -1, R: 1 };
const LETTERS = ['L', 'R'];

const Z_AXIS = new THREE.Vector3(0, 0, 1);
const IDENTITY = new THREE.Quaternion();

// Up between a and b, down between c and d.
const pulse = (t, a, b, c, d) => smoothstep(a, b, t) * (1 - smoothstep(c, d, t));
const fract = (v) => v - Math.floor(v);

function foot(p, letter, x, y, z, pitch = 0, yaw = 0, knee = 0.35) {
  const i = FOOT[letter];
  p[i] = x;
  p[i + 1] = y;
  p[i + 2] = z;
  p[i + 3] = pitch;
  p[i + 4] = yaw;
  p[i + 5] = knee;
}

// Wrist position and the direction the elbow points to. The hand follows the forearm.
function hand(p, letter, x, y, z, ex, ey, ez) {
  const i = HAND[letter];
  p[i] = x;
  p[i + 1] = y;
  p[i + 2] = z;
  p[i + 3] = ex;
  p[i + 4] = ey;
  p[i + 5] = ez;
  for (let k = 6; k < HAND_SIZE; k++) p[i + k] = 0;
}

// Fingers along d, thumb along t.
function orientThumb(p, letter, dx, dy, dz, tx, ty, tz, weight = 1) {
  const i = HAND[letter];
  p[i + 6] = dx;
  p[i + 7] = dy;
  p[i + 8] = dz;
  p[i + 9] = tx;
  p[i + 10] = ty;
  p[i + 11] = tz;
  p[i + 12] = weight;
}

// Fingers along d, palm facing n. Left and right thumbs end up on opposite sides.
function orientPalm(p, letter, dx, dy, dz, nx, ny, nz, weight = 1) {
  const s = letter === 'R' ? 1 : -1;
  orientThumb(p, letter, dx, dy, dz, s * (dy * nz - dz * ny), s * (dz * nx - dx * nz), s * (dx * ny - dy * nx), weight);
}

// Moves one hand of p towards the same hand of q, on a small arc away from the body.
function blendHand(p, q, letter, k, arc = 0) {
  if (k <= 0) return;
  const i = HAND[letter];
  for (let n = 0; n < HAND_SIZE; n++) p[i + n] = lerp(p[i + n], q[i + n], k);
  if (arc) p[i + 2] += SIDE[letter] * arc * Math.sin(Math.PI * Math.min(1, k));
}

function setAngles(q, pitch, yaw, roll) {
  return q.setFromEuler(_euler.set(roll, yaw, -pitch, 'YZX'));
}
const _euler = new THREE.Euler();

// ================================================================ two-bone IK
const _dir = new THREE.Vector3();
const _bendDir = new THREE.Vector3();
const _upper = new THREE.Vector3();
const _bx = new THREE.Vector3();
const _by = new THREE.Vector3();
const _bz = new THREE.Vector3();
const _basis = new THREE.Matrix4();

// target  where the end of the second bone goes, in the space of rootJoint.parent
// pole    direction in which the middle joint points, same space
// bend    -1 = knee (folds backwards), 1 = elbow (folds forwards)
// Targets out of reach are approached as far as the bones allow.
export function solveTwoBone(rootJoint, midJoint, target, pole, lenA, lenB, bend = -1) {
  _dir.copy(target).sub(rootJoint.position);
  const distance = _dir.length();
  if (distance < 1e-5) _dir.set(0, -1, 0);
  else _dir.multiplyScalar(1 / distance);
  const reach = clamp(distance, Math.abs(lenA - lenB) + 0.06, (lenA + lenB) * 0.9985);

  _bendDir.copy(pole).addScaledVector(_dir, -pole.dot(_dir));
  if (_bendDir.lengthSq() < 1e-8) {
    _bendDir.set(-bend, 0.01, 0);
    _bendDir.addScaledVector(_dir, -_bendDir.dot(_dir));
    if (_bendDir.lengthSq() < 1e-8) _bendDir.set(0, 1, 0);
  }
  _bendDir.normalize();

  const cosA = clamp((lenA * lenA + reach * reach - lenB * lenB) / (2 * lenA * reach), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  _upper.copy(_dir).multiplyScalar(cosA).addScaledVector(_bendDir, sinA);

  _bz.crossVectors(_dir, _bendDir).multiplyScalar(-bend).normalize();
  _by.copy(_upper).negate();
  _bx.crossVectors(_by, _bz).normalize();
  rootJoint.quaternion.setFromRotationMatrix(_basis.makeBasis(_bx, _by, _bz));

  const cosB = clamp((lenA * lenA + lenB * lenB - reach * reach) / (2 * lenA * lenB), -1, 1);
  midJoint.quaternion.setFromAxisAngle(Z_AXIS, bend * (Math.PI - Math.acos(cosB)));
}

// ================================================================ gait
// Distance covered by two steps, and the share of it a foot spends on the floor.
function gaitCycle(r) {
  return lerp(1.2, 2.9, clamp(r, 0, 1));
}
function gaitDuty(r) {
  return lerp(0.6, 0.31, clamp(r, 0, 1));
}

function footAlong(p, letter, a, along, y, width, pitch, knee = 0.25) {
  const c = Math.cos(a.psi);
  const s = Math.sin(a.psi);
  const w = SIDE[letter] * width;
  foot(p, letter, p[HX] + c * along + s * w, y, p[HZ] - s * along + c * w, pitch, a.psi * 0.9 - SIDE[letter] * 0.08, knee);
}

// Hand measured from its shoulder: forwards along the way he is going, up, outwards.
function armAlong(p, letter, a, along, up, out, poleAlong, poleUp, poleOut) {
  const c = Math.cos(a.psi);
  const s = Math.sin(a.psi);
  const w = SIDE[letter] * out;
  const e = SIDE[letter] * poleOut;
  a.arm(p, letter, c * along + s * w, up, -s * along + c * w, c * poleAlong + s * e, poleUp, -s * poleAlong + c * e);
}

function runFoot(p, letter, a, phase, reach, duty, r) {
  const q = fract(phase);
  let along;
  let y = 0;
  let pitch;
  if (q < duty) {
    const k = q / duty;
    along = lerp(reach, -reach, k);
    pitch = 0.24 * (1 - smoothstep(0, 0.25, k)) - 0.62 * r * smoothstep(0.55, 1, k);
  } else {
    const k = (q - duty) / (1 - duty);
    along = lerp(-reach, reach, k * k * (3 - 2 * k)) + 0.06 * r * Math.sin(k * Math.PI * 2);
    // Heel up behind him first, then the knee comes through
    y = lerp(0.07, 0.36, r) * Math.pow(Math.sin(Math.PI * Math.pow(k, 0.8)), 1.2);
    pitch = -0.62 * r * (1 - smoothstep(0.25, 0.75, k)) - 0.6 * r * pulse(k, 0, 0.25, 0.3, 0.65) + 0.24 * smoothstep(0.65, 1, k);
  }
  footAlong(p, letter, a, along, y, lerp(0.17, 0.135, r), pitch, 0.3);
  return along;
}

// ================================================================ poses
function stance(p) {
  p.fill(0);
  p[HX] = -0.03;
  p[HY] = STAND;
  p[HP] = 0.2;
  p[SP] = 0.1;
  p[CP] = 0.08;
  p[GP] = 0.05;
  foot(p, 'L', 0.17, 0, -0.2, 0, 0.18, 0.35);
  foot(p, 'R', -0.19, 0, 0.2, 0, -0.32, 0.35);
}

function breathe(p, a, amount = 1) {
  const b = Math.sin(a.now * 1.75);
  p[HY] += 0.005 * b * amount;
  p[CP] -= 0.018 * b * amount;
  p[SP] += 0.008 * b * amount;
}

function restingArms(p, a) {
  a.torso(p);
  a.arm(p, 'L', 0.14, -0.42, -0.07, -0.7, -0.2, -0.7);
  a.arm(p, 'R', 0.15, -0.38, 0.07, -0.7, 0, 0.9);
}

function idlePose(p, a) {
  stance(p);
  breathe(p, a);
  // Weight from one bad knee to the other
  const sway = Math.sin(a.now * 0.62);
  p[HZ] += 0.018 * sway;
  p[HR] -= 0.02 * sway;
  p[CR] += 0.024 * sway;
  p[GW] = a.psi * 0.25 + 0.05 * Math.sin(a.now * 0.41);
  restingArms(p, a);
}

function neckHand(p, a, k) {
  const q = a.scratch;
  const rub = Math.sin(a.t * 7.5);
  const v = a.chestPoint(-0.13, 0.275 + 0.012 * Math.cos(a.t * 7.5), 0.19 + 0.022 * rub);
  hand(q, 'R', v.x, v.y, v.z, 0.45, 0.75, 0.7);
  orientPalm(q, 'R', -0.12, -0.05, -1, 1, -0.1, 0);
  blendHand(p, q, 'R', k, 0.16);
}

function runPose(p, a) {
  const r = clamp(Math.abs(a.speed) / HERO.runSpeed, 0, 1.1);
  const duty = gaitDuty(r);
  const reach = (gaitCycle(r) * duty) / 2;
  p.fill(0);
  p[HX] = 0.02 * r;
  const sL = runFoot(p, 'L', a, a.phase, reach, duty, r);
  const sR = runFoot(p, 'R', a, a.phase + 0.5, reach, duty, r);
  const swing = clamp((sR - sL) / (2 * reach), -1.15, 1.15);
  const beat = Math.cos(2 * TAU * (a.phase - duty / 2));
  const roll = Math.cos(TAU * (a.phase - duty / 2));

  // Heavy: he drops into every step, with the belt arriving a moment later
  p[HY] = lerp(0.785, 0.772, r) - lerp(0.012, 0.034, r) * beat;
  p[HP] = lerp(0.18, 0.27, r) + 0.03 * beat;
  p[HW] = a.psi * 0.72 + 0.15 * swing * r;
  p[HR] = 0.05 * roll * r;
  p[SP] = 0.12;
  p[SW] = -a.psi * 0.14 - 0.13 * swing * r;
  p[SR] = -0.04 * roll * r;
  p[CP] = 0.09 + 0.035 * beat * r;
  p[CW] = -a.psi * 0.16 - 0.17 * swing * r;
  p[CR] = -0.03 * roll * r;
  p[GP] = 0.03 + 0.03 * beat * r;
  p[GW] = a.psi * 0.42;
  p[GR] = 0.03 * roll * r;

  a.torso(p);
  for (const letter of LETTERS) {
    const k = letter === 'L' ? swing : -swing;
    armAlong(p, letter, a, 0.15 + 0.21 * k * r, -0.27 + 0.11 * k * r, 0.03 - 0.05 * Math.max(0, k), -0.85, -0.45, 0.45);
  }
}

function jumpPose(p, a) {
  const push = 1 - smoothstep(0, 0.12, a.t);
  p.fill(0);
  p[HY] = 0.84;
  p[HP] = 0.2;
  p[HW] = a.psi * 0.6;
  p[SP] = 0.12;
  p[CP] = 0.05;
  p[CW] = -a.psi * 0.25;
  p[GP] = -0.1;
  p[GW] = a.psi * 0.45;
  footAlong(p, 'L', a, 0.27, lerp(0.36, 0.1, push), 0.15, -0.25, 0.35);
  footAlong(p, 'R', a, lerp(-0.3, -0.2, push), lerp(0.17, 0.02, push), 0.14, -0.85, 0.25);
  a.torso(p);
  armAlong(p, 'L', a, 0.3, -0.12, 0.06, -0.6, -0.7, 0.5);
  armAlong(p, 'R', a, 0.04, 0.02 + 0.08 * Math.min(1, a.t * 6), 0.36, -0.7, -0.5, 0.5);
}

// Not panic. An assessment of the distance.
function fallPose(p, a) {
  const row = Math.sin(a.t * 13);
  const down = smoothstep(0, 0.3, a.t);
  p.fill(0);
  p[HY] = 0.83;
  p[HP] = 0.12;
  p[HW] = a.psi * 0.55;
  p[SP] = 0.06;
  p[CP] = 0.02;
  p[CW] = -a.psi * 0.2;
  p[CR] = 0.05 * row;
  p[GP] = 0.22 * down;
  p[GW] = a.psi * 0.45;
  footAlong(p, 'L', a, 0.2, lerp(0.22, 0.06, down), 0.18, 0.12, 0.4);
  footAlong(p, 'R', a, -0.2, lerp(0.14, 0.03, down), 0.17, -0.42, 0.3);
  a.torso(p);
  armAlong(p, 'L', a, 0.14 + 0.06 * row, 0.04, 0.36, -0.6, -0.6, 0.4);
  armAlong(p, 'R', a, 0.02 - 0.09 * row, 0.14 + 0.07 * row, 0.38, -0.6, -0.6, 0.4);
}

function landPose(p, a) {
  const k = smoothstep(0, 0.06, a.t) * (1 - smoothstep(0.14, 0.46, a.t));
  stance(p);
  p[HY] -= 0.2 * k;
  p[HP] += 0.24 * k;
  p[SP] += 0.14 * k;
  p[CP] += 0.06 * k;
  p[GP] += 0.12 * k;
  p[GW] = a.psi * 0.3;
  restingArms(p, a);
  const q = a.scratch;
  hand(q, 'R', 0.2, 0.6, 0.3, -0.7, 0.3, 0.9);
  blendHand(p, q, 'R', k);
}

function climbPose(p, a) {
  const phase = a.state.climbPhase;
  // Angle between his forward and the ladder
  let front = (Math.PI / 2 - a.yaw) % TAU;
  if (front > Math.PI) front -= TAU;
  else if (front < -Math.PI) front += TAU;

  p.fill(0);
  const wave = Math.sin(TAU * phase);
  p[HY] = 0.85;
  p[HP] = 0.14;
  p[HW] = front * 0.75;
  p[HR] = 0.07 * wave;
  p[SP] = 0.05;
  p[SR] = -0.06 * wave;
  p[CP] = 0.02;
  p[CR] = -0.05 * wave;
  p[GP] = -0.16;
  p[GW] = clamp(a.psi * 0.5, -0.7, 0.7);

  const hold = (q, top) => {
    const f = fract(q);
    if (f < 0.5) return top - f * CLIMB_CYCLE;
    return lerp(top - CLIMB_CYCLE / 2, top, smoothstep(0.5, 0.95, f));
  };
  const off = (q) => Math.sin(Math.PI * clamp((fract(q) - 0.5) * 2, 0, 1));
  for (const letter of LETTERS) {
    const side = SIDE[letter];
    const handPhase = letter === 'L' ? phase : phase + 0.5;
    const footPhase = letter === 'L' ? phase + 0.5 : phase;
    const f = a.fromWorld(side * 0.13, -0.2 + 0.09 * off(footPhase));
    foot(p, letter, f.x, hold(footPhase, 0.58), f.z, 0.1 - 0.35 * off(footPhase), front - side * 0.25, 0.85);
    const h = a.fromWorld(side * 0.2, -0.27 + 0.07 * off(handPhase));
    const hx = h.x;
    const hz = h.z;
    const e = a.fromWorld(side * 0.8, 0.3);
    hand(p, letter, hx, hold(handPhase, 1.5), hz, e.x, -0.75, e.z);
    const d = a.fromWorld(0, -0.66);
    orientPalm(p, letter, d.x, 0.75, d.z, d.x * 1.14, -0.66, d.z * 1.14, letter === 'L' ? 0.5 : 0.9);
  }
}

function slidePose(p, a) {
  const shiver = Math.sin(a.t * 70) * 0.004;
  p.fill(0);
  p[HX] = -0.06;
  p[HY] = 0.255 + shiver;
  p[HP] = -0.5;
  p[HW] = a.psi * 0.8;
  p[SP] = -0.24;
  p[CP] = -0.14;
  p[CW] = -a.psi * 0.2;
  p[GP] = 0.02;
  p[GW] = a.psi * 0.5;
  footAlong(p, 'R', a, 0.7, 0.015, 0.12, 0.42 + shiver * 4, 0.1);
  footAlong(p, 'L', a, 0.16, 0.02, 0.2, -0.5, 0.9);
  a.torso(p);
  armAlong(p, 'L', a, 0.36, -0.1, 0, -0.4, -0.8, 0.5);
  armAlong(p, 'R', a, -0.26, -0.38, 0.16, -0.6, 0.4, 0.7);
}

function hurtPose(p, a) {
  const k = smoothstep(0, 0.05, a.t) * (1 - 0.6 * smoothstep(0.14, 0.34, a.t));
  stance(p);
  p[HY] += 0.02 - 0.05 * k;
  p[HX] = -0.07 * k;
  p[HP] = lerp(0.2, -0.16, k);
  p[SP] = lerp(0.1, -0.16, k);
  p[CP] = lerp(0.08, -0.14, k);
  p[CR] = 0.14 * k;
  p[GP] = 0.28 * k;
  p[GR] = -0.14 * k;
  p[GW] = a.psi * 0.3;
  footAlong(p, 'L', a, 0.28, 0.12 * k, 0.17, 0.3 * k, 0.4);
  footAlong(p, 'R', a, -0.26, 0, 0.18, -0.1, 0.4);
  a.torso(p);
  armAlong(p, 'L', a, 0.3, -0.06 + 0.1 * k, 0.22, -0.6, -0.5, 0.5);
  armAlong(p, 'R', a, 0.24, 0 + 0.14 * k, 0.28, -0.6, -0.5, 0.5);
}

// The only time all day that he stands up straight.
function specialPose(p, a) {
  const t = a.t;
  const { crack, end } = SPECIAL_TIMING;
  const up = smoothstep(crack - 0.05, crack + 0.05, t);
  const down = smoothstep(end - 0.32, end, t);
  const load = smoothstep(0, 0.32, t) * (1 - up);
  const open = up * (1 - down);
  const strain = pulse(t, 0.25, 0.42, crack - 0.03, crack) * Math.sin(t * 95);
  const ring = up * Math.exp(-(t - crack) * 9) * Math.sin((t - crack) * 46);
  const still = 1 - Math.max(load, open);

  p.fill(0);
  p[HX] = -0.03 * still + 0.05 * open - 0.04 * load;
  p[HY] = STAND - 0.1 * load + 0.142 * open + strain * 0.004;
  p[HP] = 0.2 + 0.16 * load - 0.3 * open;
  p[SP] = 0.1 + 0.16 * load - 0.34 * open - 0.05 * ring;
  p[CP] = 0.08 + 0.12 * load - 0.3 * open - 0.06 * ring;
  p[CR] = strain * 0.012;
  p[GP] = 0.05 + 0.2 * load - 0.42 * open;
  p[GR] = strain * 0.02;
  p[GW] = a.psi * 0.25;
  foot(p, 'L', lerp(0.17, 0.06, open), 0, lerp(-0.2, -0.15, open), 0, 0.2, 0.4);
  foot(p, 'R', lerp(-0.19, 0.02, open), 0, lerp(0.2, 0.15, open), 0, -0.3, 0.4);
  restingArms(p, a);

  const k = smoothstep(0, 0.26, t) * (1 - down);
  const q = a.scratch;
  const press = 0.02 * load;
  let v = a.spinePoint(-0.2 + press, 0.07, 0.15);
  hand(q, 'R', v.x, v.y, v.z, -0.7, 0.1, 1);
  orientPalm(q, 'R', 0.1, -0.75, -0.6, 1, 0.1, 0);
  blendHand(p, q, 'R', k, 0.12);
  v = a.spinePoint(-0.215 + press, 0.08, -0.16);
  hand(q, 'L', v.x, v.y, v.z, -0.7, 0.1, -1);
  orientPalm(q, 'L', -0.2, -0.95, 0.15, 1, -0.2, 0);
  blendHand(p, q, 'L', k, 0.12);
}

function phonePose(p, a) {
  idlePose(p, a);
  p[GP] += 0.08;
  p[SP] += 0.04;
}

// The picture on the box.
function posterPose(p, a) {
  p.fill(0);
  const sway = Math.sin(a.now * 0.8);
  p[HX] = -0.08;
  p[HY] = 0.715;
  p[HZ] = 0.01 * sway;
  p[HP] = 0.32;
  p[HW] = 0.08;
  p[SP] = 0.1;
  p[CP] = 0.04;
  p[CW] = -0.1;
  p[CR] = -0.05 + 0.012 * sway;
  p[GP] = 0.03;
  p[GW] = 0.05 * Math.sin(a.now * 0.37);
  p[GR] = 0.05;
  breathe(p, a, 1.2);
  foot(p, 'L', 0.07, 0, -0.43, 0, 0.5, 0.75);
  foot(p, 'R', -0.03, 0, 0.43, 0, -0.6, 0.75);
  hand(p, 'L', 0.36, 0.93 + 0.004 * sway, -0.37, -0.4, -0.35, -1);
  orientThumb(p, 'L', 0.86, 0.02, 0.5, 0, 1, 0);
  hand(p, 'R', 0.3, 0.9, 0.2, -0.35, 0.15, 1);
  orientThumb(p, 'R', 0.4, -0.12, -0.9, 0.25, 0.95, 0);
}

function sitBase(p, a, seat, slump) {
  p.fill(0);
  p[HY] = seat + 0.135;
  p[HP] = -0.04 + slump * 0.1;
  p[SP] = 0.18 + slump * 0.14;
  p[CP] = 0.16 + slump * 0.1;
  p[GP] = 0.08;
  const b = Math.sin(a.now * 1.5);
  p[CP] -= 0.02 * b;
  p[HY] += 0.002 * b;
}

// 06:00. The last coffee for twelve hours.
function sitTailgatePose(p, a) {
  const seat = a.seat ?? 0.565;
  const rest = a.footRest ?? 0;
  const sip = pulse(a.t % 5.4, 0.5, 1.1, 1.9, 2.5);
  sitBase(p, a, seat, 0.4);
  p[GP] -= 0.2 * sip;
  p[CP] -= 0.08 * sip;
  foot(p, 'L', 0.35, rest, -0.18, 0, 0.2, 0.4);
  foot(p, 'R', 0.43, rest, 0.19, 0.05, -0.24, 0.4);
  a.torso(p);
  hand(p, 'L', 0.27, seat + 0.25, -0.19, -0.6, 0.2, -0.9);
  orientPalm(p, 'L', 0.9, -0.3, 0.2, 0.2, -1, 0, 0.8);
  const low = a.chestPoint(0.31, -0.06, 0.13);
  hand(p, 'R', low.x, low.y, low.z, -0.4, -0.8, 0.6);
  orientThumb(p, 'R', 0.72, 0.2, -0.62, 0, 1, 0);
  const q = a.scratch;
  const high = a.headPoint(0.15, -0.085, 0.115);
  hand(q, 'R', high.x, high.y, high.z, 0.1, -0.8, 0.8);
  orientThumb(q, 'R', 0.2, 0.35, -0.9, -0.35, 0.93, 0.25);
  blendHand(p, q, 'R', sip);
}

// 17:58.
function sitStepPose(p, a) {
  const seat = a.seat ?? 0.35;
  const rest = a.footRest ?? 0.18;
  const sigh = pulse(a.t, 0.5, 1.1, 1.3, 2.2);
  sitBase(p, a, seat, 0.75);
  p[CP] += -0.1 * sigh + 0.04 * smoothstep(1.3, 2.2, a.t);
  p[GP] = 0.06 - 0.1 * sigh;
  p[GW] = 0.06 * Math.sin(a.now * 0.5);
  p[GR] = 0.04;
  foot(p, 'L', 0.4, rest, -0.2, 0, 0.22, 0.5);
  foot(p, 'R', 0.47, rest, 0.2, 0, -0.26, 0.5);
  hand(p, 'L', 0.42, seat + 0.36, -0.18, -0.6, -0.4, -0.8);
  orientThumb(p, 'L', 0.75, -0.5, 0.35, 0.5, 0.85, 0.1, 0.8);
  hand(p, 'R', 0.4, seat + 0.43, 0.15, -0.6, -0.5, 0.8);
  orientThumb(p, 'R', 0.86, 0.02, -0.5, 0, 1, 0);
}

// Both hands on the knees, a pause, and then the sound.
function getUpPose(p, a) {
  const seat = a.seat ?? 0.565;
  const rest = a.footRest ?? 0;
  const lean = smoothstep(0, 0.32, a.t);
  const up = smoothstep(0.3, 0.85, a.t);
  p.fill(0);
  p[HX] = lerp(0, GET_UP_REACH - 0.03, smoothstep(0.1, 0.75, a.t));
  p[HY] = lerp(seat + 0.135, STAND + rest, up);
  p[HP] = lerp(0.02, 0.2, up) + 0.36 * lean * (1 - up);
  p[SP] = 0.2 + 0.08 * lean - 0.16 * up;
  p[CP] = 0.18 - 0.1 * up;
  p[GP] = 0.08 + 0.1 * lean * (1 - up);
  foot(p, 'L', GET_UP_REACH + lerp(0.02, 0.14, up), rest, -0.19, 0, 0.2, 0.4);
  foot(p, 'R', GET_UP_REACH + lerp(0.07, -0.16, up), rest + 0.05 * pulse(a.t, 0.5, 0.62, 0.68, 0.8), 0.2, 0, -0.28, 0.4);
  restingArms(p, a);
  const q = a.scratch;
  const k = smoothstep(0, 0.2, a.t) * (1 - smoothstep(0.6, 0.95, a.t));
  for (const letter of LETTERS) {
    const side = SIDE[letter];
    hand(q, letter, lerp(0.3, 0.42, up), lerp(seat + 0.27, 0.66 + rest, up), side * 0.21, -0.6, 0.3, side * 0.9);
    orientPalm(q, letter, 0.85, -0.5, 0, 0.3, -1, 0, 0.8);
    blendHand(p, q, letter, k);
  }
}

function punchClockPose(p, a) {
  const reach = pulse(a.t, 0.08, 0.38, 0.62, 0.95);
  const punch = pulse(a.t, 0.42, 0.49, 0.5, 0.6);
  stance(p);
  breathe(p, a);
  p[CP] += 0.06 * reach;
  p[CW] = 0.16 * reach;
  p[GP] += 0.08 * reach;
  restingArms(p, a);
  const q = a.scratch;
  hand(q, 'R', 0.47 + 0.05 * punch, 1.2 - 0.02 * punch, 0.1, -0.5, -0.8, 0.5);
  orientThumb(q, 'R', 0.97, -0.05, -0.2, 0, 1, 0);
  blendHand(p, q, 'R', reach);
}

function helmetPose(p, a) {
  const k = pulse(a.t, 0, 0.25, 0.68, 1);
  const raised = 1 - smoothstep(0.28, 0.5, a.t);
  stance(p);
  breathe(p, a);
  p[HY] -= 0.02 * pulse(a.t, 0.44, 0.52, 0.54, 0.7);
  p[GP] += 0.1 * k;
  restingArms(p, a);
  const q = a.scratch;
  for (const letter of LETTERS) {
    const side = SIDE[letter];
    const v = a.headPoint(0.01, 0.04 + 0.16 * raised, side * 0.165);
    hand(q, letter, v.x, v.y, v.z, 0.5, -0.3, side * 0.9);
    orientPalm(q, letter, 0.1, 0.98, -side * 0.1, 0, 0, -side);
    blendHand(p, q, letter, k, 0.1);
  }
}

// fade      seconds to blend in
// duration  one-shot length; afterwards he idles
// aim       the pistol may be raised on top of it
// feet      soles follow the floor and the hips stay within reach of them
export const CLIPS = {
  posterPose: { fade: 0.4, feet: true, pose: posterPose },
  idle: { fade: 0.18, aim: true, feet: true, pose: idlePose },
  neckRub: {
    fade: 0.2, duration: 2.8, aim: true, feet: true,
    pose(p, a) {
      idlePose(p, a);
      const k = pulse(a.t, 0.05, 0.5, 2.2, 2.75);
      p[GP] += 0.17 * k;
      p[GR] += (0.05 + 0.07 * Math.sin(a.t * 2.4)) * k;
      p[CP] += 0.05 * k;
      a.torso(p);
      neckHand(p, a, k);
    },
  },
  run: { fade: 0.12, aim: true, feet: true, pose: runPose },
  jump: { fade: 0.07, aim: true, pose: jumpPose },
  fall: { fade: 0.16, aim: true, pose: fallPose },
  land: { fade: 0.04, duration: 0.48, aim: true, feet: true, pose: landPose },
  climb: { fade: 0.12, aim: true, pose: climbPose },
  slide: { fade: 0.07, aim: true, pose: slidePose },
  hurt: { fade: 0.04, duration: 0.4, feet: true, pose: hurtPose },
  special: { fade: 0.08, duration: SPECIAL_TIMING.end, feet: true, pose: specialPose },
  phone: { fade: 0.25, aim: true, feet: true, pose: phonePose },
  sitTailgate: { fade: 0.4, pose: sitTailgatePose },
  punchClock: { fade: 0.2, duration: 1.05, feet: true, pose: punchClockPose },
  helmetOn: { fade: 0.2, duration: 1.05, feet: true, pose: helmetPose },
  sitStep: { fade: 0.4, pose: sitStepPose },
  getUp: { fade: 0.15, duration: 1.05, pose: getUpPose },
};

// ================================================================ animator
export class HeroAnimator {
  constructor(model) {
    this.model = model;
    this.onFootstep = null;               // (letter, 'ground' | 'ladder')
    this.onKneeClick = null;
    this.autoTurn = true;
    this.specialSpeed = 1;
    this.currentClip = 'idle';

    this.state = {
      mode: 'scripted', vx: 0, vy: 0, onGround: true, facing: 1, aimX: 1, aimY: 0,
      firing: false, climbPhase: 0, phone: false, slope: 0,
    };

    // Read by the clips
    this.t = 0;
    this.now = 0;
    this.phase = 0;
    this.speed = 0;
    this.psi = 0;                         // angle from his forward to the way he is going
    this.yaw = model.root.rotation.y;
    this.seat = null;
    this.footRest = null;
    this.scratch = new Float32Array(POSE_SIZE);

    this._request = 'idle';
    this._requestOptions = {};
    this._speed = 1;
    this._fade = 0.2;
    this._blend = 1;
    this._from = new Float32Array(POSE_SIZE);
    this._target = new Float32Array(POSE_SIZE);
    this._pose = new Float32Array(POSE_SIZE);
    this._out = new Float32Array(POSE_SIZE);

    this._turn = 0;                       // 0 = facing right, 1 = left
    this._climbing = 0;
    this._aimWeight = 0;
    this._aimHold = 0;
    this._elevation = 0;
    this._muzzleHeight = HERO.muzzleHeight;
    this._phoneWeight = 0;
    this._phoneShown = false;
    this._lift = { L: 0, R: 0 };

    this._drop = new Spring(210, 19);
    this._kick = new Spring(420, 26);
    this._bounce = new Spring(240, 11);
    this._jingle = new Spring(130, 6);
    this._swing = new Spring(90, 5);
    this._hipY = null;
    this._hipV = 0;
    this._lastVx = 0;

    const { loose } = model;
    for (const pivot of [...loose.pouches, loose.keys]) pivot.rotation.order = 'YXZ';

    this._hipsP = new THREE.Vector3();
    this._spineP = new THREE.Vector3();
    this._chestP = new THREE.Vector3();
    this._headP = new THREE.Vector3();
    this._hipsQ = new THREE.Quaternion();
    this._spineL = new THREE.Quaternion();
    this._spineQ = new THREE.Quaternion();
    this._chestL = new THREE.Quaternion();
    this._chestQ = new THREE.Quaternion();
    this._neckQ = new THREE.Quaternion();
    this._headQ = new THREE.Quaternion();
    this._q = new THREE.Quaternion();
    this._q2 = new THREE.Quaternion();
    this._inverse = new THREE.Quaternion();
    this._v = new THREE.Vector3();
    this._w = new THREE.Vector3();
    this._a = new THREE.Vector3();
    this._b = new THREE.Vector3();
    this._c = new THREE.Vector3();
    this._ankles = { L: new THREE.Vector3(), R: new THREE.Vector3() };

    this.update(0, 0);
  }

  // ---------------------------------------------------------------- orders
  play(clipName, { fade, speed = 1, seat, footRest, restart = false } = {}) {
    if (!CLIPS[clipName]) {
      console.warn(`HeroAnimator: no clip called "${clipName}"`);
      return;
    }
    if (seat !== undefined) this.seat = seat;
    if (footRest !== undefined) this.footRest = footRest;
    this._request = clipName;
    this._requestOptions = { fade, speed };
    if (this.state.mode !== 'scripted') return;
    if (clipName !== this.currentClip || restart) this._start(clipName, fade, speed);
    else this._speed = speed;
  }

  setState(next) {
    const before = this.state.mode;
    Object.assign(this.state, next);
    if (before === 'scripted' && this.state.mode !== 'scripted') {
      this._request = null;
      this.seat = null;
      this.footRest = null;
    }
    if (this.state.firing) this._aimHold = AIM_HOLD;
  }

  recoil(amount = 1) {
    this._kick.kick(2.1 * amount);
  }

  land(impact) {
    const force = clamp(impact / HERO.maxFall, 0, 1);
    this._drop.kick(0.6 + 2.6 * force);
    if (impact < HERO.hardLanding) return;
    if (this.state.mode === 'ground' && Math.abs(this.state.vx) < 0.7) {
      this._request = 'land';
      this._requestOptions = {};
      if (this.currentClip === 'land') this._start('land');
    }
    if (this.onKneeClick) this.onKneeClick();
  }

  // For cuts: no blending from whatever he did before.
  snap() {
    this._blend = 1;
    this._turn = this.state.facing > 0 ? 0 : 1;
    this._climbing = this.state.mode === 'climb' ? 1 : 0;
    this._aimWeight = 0;
    this._aimHold = 0;
    this._lift.L = 0;
    this._lift.R = 0;
    for (const spring of [this._drop, this._kick, this._bounce, this._jingle, this._swing]) {
      spring.value = 0;
      spring.velocity = 0;
    }
    this._hipY = null;
    this._hipV = 0;
  }

  get aimWeight() {
    return this._aimWeight;
  }

  // ---------------------------------------------------------------- services for the clips
  // Works out the back for a pose; chestPoint, headPoint and arm refer to the last one.
  torso(p) {
    const J = this.model.joints;
    this._hipsP.set(p[HX], p[HY], p[HZ]);
    setAngles(this._hipsQ, p[HP], p[HW], p[HR]);
    setAngles(this._spineL, p[SP], p[SW], p[SR]);
    setAngles(this._chestL, p[CP], p[CW], p[CR]);
    setAngles(this._headQ, p[GP], p[GW], p[GR]);
    this._spineP.copy(J.spine.position).applyQuaternion(this._hipsQ).add(this._hipsP);
    this._spineQ.multiplyQuaternions(this._hipsQ, this._spineL);
    this._chestP.copy(J.chest.position).applyQuaternion(this._spineQ).add(this._spineP);
    this._chestQ.multiplyQuaternions(this._spineQ, this._chestL);
    this._neckQ.copy(this._chestQ).slerp(this._headQ, 0.5);
    this._headP.copy(J.neck.position).applyQuaternion(this._chestQ).add(this._chestP);
    this._headP.add(this._v.copy(J.head.position).applyQuaternion(this._neckQ));
  }

  // These three share one result vector: use it before asking again.
  spinePoint(x, y, z) {
    return this._w.set(x, y, z).applyQuaternion(this._spineQ).add(this._spineP);
  }

  chestPoint(x, y, z) {
    return this._w.set(x, y, z).applyQuaternion(this._chestQ).add(this._chestP);
  }

  headPoint(x, y, z) {
    return this._w.set(x, y, z).applyQuaternion(this._headQ).add(this._headP);
  }

  // Wrist measured from its shoulder, along the axes of the root.
  arm(p, letter, x, y, z, ex, ey, ez) {
    const shoulder = this.model.joints[`shoulder${letter}`].position;
    const v = this.chestPoint(shoulder.x, shoulder.y, shoulder.z);
    hand(p, letter, v.x + x, v.y + y, v.z + z, ex, ey, ez);
  }

  // Horizontal offset in the world to the space of the root.
  fromWorld(dx, dz) {
    const c = Math.cos(this.yaw);
    const s = Math.sin(this.yaw);
    return this._v.set(dx * c - dz * s, 0, dx * s + dz * c);
  }

  // ---------------------------------------------------------------- frame
  update(dt, time, groundAt = null) {
    this.now += dt;
    this._turnRoot(dt);
    this._choose();
    this._advance(dt);

    const clip = CLIPS[this.currentClip];
    clip.pose(this._target, this);
    this._blend = Math.min(1, this._blend + dt / this._fade);
    const k = this._blend * this._blend * (3 - 2 * this._blend);
    for (let i = 0; i < POSE_SIZE; i++) this._pose[i] = lerp(this._from[i], this._target[i], k);

    const p = this._out;
    p.set(this._pose);
    this._settle(p, dt, clip, groundAt);
    this._layerAim(p, dt, clip);
    this._layerPhone(p, dt);
    this._apply(p, clip);
    this._dangle(p, dt);
  }

  _turnRoot(dt) {
    const s = this.state;
    const root = this.model.root;
    if (!this.autoTurn) {
      this.yaw = root.rotation.y;
      this.psi = 0;
      return;
    }
    this._turn = damp(this._turn, s.facing > 0 ? 0 : 1, 17, dt);
    this._climbing = damp(this._climbing, s.mode === 'climb' ? 1 : 0, 14, dt);
    const heading = lerp(0, -Math.PI, this._turn);
    const walking = lerp(-VIEW, VIEW - Math.PI, this._turn);
    const view = lerp(CLIMB_VIEW, CLIMB_AIM_VIEW, this._aimWeight);
    const climbing = lerp(view, -Math.PI - view, this._turn);
    this.yaw = lerp(walking, climbing, this._climbing);
    this.psi = heading - this.yaw;
    root.rotation.set(0, this.yaw, 0);
  }

  _choose() {
    const s = this.state;
    if (s.mode === 'scripted') return;
    let wanted;
    let options = {};
    switch (s.mode) {
      case 'climb': wanted = 'climb'; break;
      case 'slide': wanted = 'slide'; break;
      case 'hurt': wanted = 'hurt'; break;
      case 'special':
        wanted = 'special';
        options = { speed: this.specialSpeed };
        break;
      case 'air': wanted = s.vy > 0.5 ? 'jump' : 'fall'; break;
      default:
        if (Math.abs(s.vx) > 0.7) wanted = 'run';
        else if (this._request && !(s.firing && this._request !== 'land')) {
          wanted = this._request;
          options = this._requestOptions;
        } else wanted = 'idle';
    }
    if (wanted !== this._request) this._request = null;
    if (wanted !== this.currentClip) this._start(wanted, options.fade, options.speed);
  }

  _start(name, fade = CLIPS[name].fade, speed = 1) {
    this._from.set(this._pose);
    this._blend = fade > 0 ? 0 : 1;
    this._fade = Math.max(0.001, fade);
    this._speed = speed ?? 1;
    this.currentClip = name;
    this.t = 0;
    if (name === 'run') this.phase = fract(this.phase);
  }

  _advance(dt) {
    const s = this.state;
    const clip = CLIPS[this.currentClip];
    const before = this.t;
    this.t += dt * this._speed;

    if (this.currentClip === 'getUp' && before < 0.36 && this.t >= 0.36 && this.onKneeClick) this.onKneeClick();

    if (clip.duration && this.t >= clip.duration) {
      if (s.mode === 'scripted') {
        this._request = 'idle';
        // He has left the seat, so idling continues where he now stands.
        if (this.currentClip !== 'getUp') this._start('idle');
        else this.t = clip.duration;
      } else if (this._request === this.currentClip) {
        this._request = null;
      }
    }

    this.speed = s.vx * s.facing;
    if (s.mode === 'scripted' && s.vx === 0) this.speed = 3.2 * this._speed;
    if (this.currentClip === 'run') {
      const r = Math.abs(this.speed) / HERO.runSpeed;
      const was = this.phase;
      this.phase += (this.speed * dt) / gaitCycle(r);
      if (Math.floor(was) !== Math.floor(this.phase)) this._step('L', 'ground');
      if (Math.floor(was + 0.5) !== Math.floor(this.phase + 0.5)) this._step('R', 'ground');
    } else if (this.currentClip === 'climb') {
      const half = Math.floor(s.climbPhase * 2);
      if (this._rung !== undefined && this._rung !== half) this._step(half % 2 ? 'R' : 'L', 'ladder');
      this._rung = half;
    } else {
      this._rung = undefined;
    }
  }

  _step(letter, surface) {
    if (this.onFootstep) this.onFootstep(letter, surface);
  }

  // ---------------------------------------------------------------- layers
  // Uneven floor below each sole, and the knees taking the landing.
  _settle(p, dt, clip, groundAt) {
    const s = this.state;
    const root = this.model.root;
    const useFloor = clip.feet && groundAt && s.onGround && s.mode !== 'scripted';
    const c = Math.cos(this.yaw);
    const n = Math.sin(this.yaw);
    for (const letter of LETTERS) {
      const i = FOOT[letter];
      let wish = 0;
      if (useFloor) {
        const x = root.position.x + p[i] * c + p[i + 2] * n;
        const ground = groundAt(x, root.position.y + 0.42);
        if (ground !== null && ground !== undefined) {
          const d = ground - root.position.y;
          if (d > -0.45) wish = clamp(d, -0.34, 0.4);
        }
      }
      this._lift[letter] = damp(this._lift[letter], wish, useFloor ? 32 : 18, dt);
      p[i + 1] += this._lift[letter];
    }
    const common = Math.min(this._lift.L, this._lift.R) * 0.88;
    p[HY] += common;
    p[HAND.L + 1] += common;
    p[HAND.R + 1] += common;

    this._drop.update(dt);
    if (clip.feet) {
      const drop = clamp(this._drop.value, -0.03, 0.22);
      p[HY] -= drop;
      p[HP] += drop * 0.7;
      p[SP] += drop * 0.5;
      p[HAND.L + 1] -= drop;
      p[HAND.R + 1] -= drop;
    }
  }

  // The left arm finds its own way to the right height, whatever the rest of him is doing.
  _layerAim(p, dt, clip) {
    const s = this.state;
    this._kick.update(dt);
    this._aimHold = Math.max(0, this._aimHold - dt);
    const wanted = clip.aim && s.mode !== 'scripted' && (s.firing || this._aimHold > 0) ? 1 : 0;
    this._aimWeight = damp(this._aimWeight, wanted, wanted ? 30 : clip.aim ? 7 : 20, dt);
    const elevation = Math.atan2(s.aimY, Math.max(0.001, Math.abs(s.aimX)));
    this._elevation = damp(this._elevation, elevation, 26, dt);
    this._muzzleHeight = damp(this._muzzleHeight, s.mode === 'slide' ? HERO.slideMuzzleHeight : HERO.muzzleHeight, 24, dt);
    const w = this._aimWeight;
    if (w < 0.004) return;

    const kick = clamp(this._kick.value, -0.02, 0.1);
    const e = this._elevation + kick * 2.4;
    p[CW] += this.psi * 0.3 * w;
    p[CP] -= (0.22 * this._elevation + kick * 0.5) * w;
    p[GW] = lerp(p[GW], this.psi * 0.72, w);
    p[GP] = lerp(p[GP], -this._elevation * 0.55, w);
    p[GR] = lerp(p[GR], -0.05, w);
    this.torso(p);

    const c = Math.cos(this.psi);
    const n = Math.sin(this.psi);
    const ce = Math.cos(e);
    const se = Math.sin(e);
    // d = along the barrel, u = towards the sights, r = to his right
    const d = this._a.set(c * ce, se, -n * ce);
    const u = this._b.set(-c * se, ce, n * se);
    const r = this._c.set(n, 0, c);
    const scale = this.model.pistol.scale.x;
    const muzzle = this.model.muzzle.position;
    const forward = HERO.muzzleForward + 0.04 - kick;
    const back = muzzle.x * scale + 0.083;
    const x = c * 0.1 + d.x * (forward - back) - u.x * muzzle.y * scale - r.x * (0.1 + 0.032);
    const y = this._muzzleHeight + d.y * (forward - back) - u.y * muzzle.y * scale;
    const z = -n * 0.1 + d.z * (forward - back) - u.z * muzzle.y * scale - r.z * (0.1 + 0.032);
    const q = this.scratch;
    hand(q, 'L', x, y, z, -c * 0.35 - r.x * 0.55, -0.85, n * 0.35 - r.z * 0.55);
    orientThumb(q, 'L', d.x, d.y, d.z, u.x, u.y, u.z);
    blendHand(p, q, 'L', w);
  }

  // "I'm at work, love."
  _layerPhone(p, dt) {
    const on = this.state.phone || this.currentClip === 'phone';
    this._phoneWeight = damp(this._phoneWeight, on ? 1 : 0, on ? 9 : 12, dt);
    const w = this._phoneWeight;
    const shown = on ? w > 0.25 : w > 0.45;
    if (shown !== this._phoneShown) {
      this._phoneShown = shown;
      this.model.setPhoneVisible(shown);
    }
    if (w < 0.004) return;
    p[GR] += 0.15 * w;
    p[GP] += 0.04 * w;
    this.torso(p);
    const q = this.scratch;
    const v = this.headPoint(-0.046, -0.04, 0.188);
    hand(q, 'R', v.x, v.y, v.z, 0.75, -0.6, 0.6);
    const d = this._a.set(0.55, 0.83, 0.05).applyQuaternion(this._headQ);
    const n = this._b.set(0, 0.05, -1).applyQuaternion(this._headQ);
    orientPalm(q, 'R', d.x, d.y, d.z, n.x, n.y, n.z);
    blendHand(p, q, 'R', w, 0.12);
  }

  // ---------------------------------------------------------------- pose to joints
  _apply(p, clip) {
    const J = this.model.joints;
    const L = this.model.lengths;
    this.torso(p);

    // Ankles: high enough for the lowest point of a tilted sole to touch its height
    let excess = 0;
    const longest = (L.thigh + L.shin) * 0.996;
    for (const letter of LETTERS) {
      const i = FOOT[letter];
      const sin = Math.sin(p[i + 3]);
      const cos = Math.cos(p[i + 3]);
      const tip = sin < 0 ? L.footToe : L.footHeel;
      const ankle = this._ankles[letter].set(p[i], p[i + 1] + L.ankle * cos - tip * sin, p[i + 2]);
      if (!clip.feet) continue;
      const hip = this._v.copy(J[`hip${letter}`].position).applyQuaternion(this._hipsQ).add(this._hipsP);
      const flat = Math.hypot(ankle.x - hip.x, ankle.z - hip.z);
      const tall = Math.sqrt(Math.max(0.01, longest * longest - flat * flat));
      const standing = 1 - smoothstep(0.02, 0.09, p[i + 1] - this._lift[letter]);
      excess = Math.max(excess, (hip.y - ankle.y - tall) * standing);
    }
    if (excess > 0) {
      this._hipsP.y -= excess;
      this._chestP.y -= excess;
    }

    J.hips.position.copy(this._hipsP);
    J.hips.quaternion.copy(this._hipsQ);
    J.spine.quaternion.copy(this._spineL);
    J.chest.quaternion.copy(this._chestL);
    this._inverse.copy(this._chestQ).invert();
    J.neck.quaternion.multiplyQuaternions(this._inverse, this._neckQ);
    this._inverse.copy(this._neckQ).invert();
    J.head.quaternion.multiplyQuaternions(this._inverse, this._headQ);

    for (const letter of LETTERS) {
      this._applyLeg(p, letter, J, L);
      this._applyArm(p, letter, J, L);
    }
  }

  _applyLeg(p, letter, J, L) {
    const i = FOOT[letter];
    const hip = J[`hip${letter}`];
    const knee = J[`knee${letter}`];
    const yaw = p[i + 4];
    this._inverse.copy(this._hipsQ).invert();
    const target = this._v.copy(this._ankles[letter]).sub(this._hipsP).applyQuaternion(this._inverse);
    const pole = this._w.set(Math.cos(yaw), 0.5, -Math.sin(yaw) + SIDE[letter] * p[i + 5]).applyQuaternion(this._inverse);
    solveTwoBone(hip, knee, target, pole, L.thigh, L.shin, -1);
    // Sole as the pose wants it, whatever the leg does
    this._q.multiplyQuaternions(this._hipsQ, hip.quaternion).multiply(knee.quaternion).invert();
    setAngles(this._q2, -p[i + 3], yaw, 0);
    J[`ankle${letter}`].quaternion.multiplyQuaternions(this._q, this._q2);
  }

  _applyArm(p, letter, J, L) {
    const i = HAND[letter];
    const shoulder = J[`shoulder${letter}`];
    const elbow = J[`elbow${letter}`];
    const wrist = J[`wrist${letter}`];
    this._inverse.copy(this._chestQ).invert();
    const target = this._v.set(p[i], p[i + 1], p[i + 2]).sub(this._chestP).applyQuaternion(this._inverse);
    const pole = this._w.set(p[i + 3], p[i + 4], p[i + 5]).applyQuaternion(this._inverse);
    solveTwoBone(shoulder, elbow, target, pole, L.upperArm, L.forearm, 1);

    const weight = p[i + 12];
    const fingers = this._a.set(p[i + 6], p[i + 7], p[i + 8]);
    if (weight < 0.003 || fingers.lengthSq() < 1e-8) {
      wrist.quaternion.identity();
      return;
    }
    fingers.normalize();
    const thumb = this._b.set(p[i + 9], p[i + 10], p[i + 11]);
    thumb.addScaledVector(fingers, -thumb.dot(fingers));
    if (thumb.lengthSq() < 1e-8) {
      wrist.quaternion.identity();
      return;
    }
    thumb.normalize();
    const across = this._c.crossVectors(fingers, thumb);
    fingers.negate();
    this._q2.setFromRotationMatrix(_basis.makeBasis(thumb, fingers, across));
    this._q.multiplyQuaternions(this._chestQ, shoulder.quaternion).multiply(elbow.quaternion).invert();
    this._q.multiply(this._q2);
    wrist.quaternion.copy(IDENTITY).slerp(this._q, clamp(weight, 0, 1));
  }

  // ---------------------------------------------------------------- belt, pouches, keys
  _dangle(p, dt) {
    if (dt <= 0) return;
    const y = this.model.root.position.y + this._hipsP.y;
    if (this._hipY === null || Math.abs(y - this._hipY) > 1) {
      this._hipY = y;
      this._hipV = 0;
    }
    const v = (y - this._hipY) / dt;
    const jolt = clamp(v - this._hipV, -4, 4);
    this._hipY = y;
    this._hipV = v;
    const push = clamp(this.speed - this._lastVx, -5, 5);
    this._lastVx = this.speed;

    this._bounce.kick(-jolt * 0.9);
    this._jingle.kick(-jolt * 1.5);
    this._swing.kick(-push * 0.8 + jolt * 0.3);
    this._bounce.update(dt);
    this._jingle.update(dt);
    this._swing.update(dt);

    const { pouches, keys } = this.model.loose;
    const lean = Math.max(0, p[HP]) * 0.25;
    pouches.forEach((pouch, i) => {
      const value = this._bounce.value * (1 - i * 0.09);
      pouch.rotation.x = -clamp(0.02 + Math.abs(value) * 1.1, 0, 0.5);
      pouch.rotation.z = clamp(this._swing.value * 0.18, -0.25, 0.25) + (i % 2 ? lean : -lean) * 0.2;
    });
    keys.rotation.x = -clamp(0.06 + Math.abs(this._jingle.value) * 1.3, 0, 1);
    keys.rotation.z = clamp(this._swing.value * 0.6 + this._jingle.value * 0.5, -0.9, 0.9);
  }
}