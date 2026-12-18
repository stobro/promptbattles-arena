// HOME BY SIX — Walt's body: a jointed hierarchy of many smooth parts.
//
// Conventions for the animator:
//   * root sits between his feet on the ground and the figure faces +Z. +X is HIS left, so the
//     L joints are at +X and the R joints at -X. Turn root (rotation.y = PI / 2 faces game-right).
//   * The rest pose is standing straight with the arms hanging: every limb runs down -Y from its
//     joint and all joint rotations are zero. joint.userData.rest holds the rest position.
//   * Signs (rotation.x): hip and shoulder NEGATIVE swings the limb forward; elbow NEGATIVE bends
//     the forearm forward; knee POSITIVE bends the shin back; ankle and toe NEGATIVE lift the toes.
//     rotation.z on hipL / shoulderL POSITIVE spreads the limb outwards (NEGATIVE on the R side).
//   * dims: thigh, shin, upperArm, foreArm are joint-to-joint lengths. hipHeight is the height of
//     the hip joints with straight legs; standHeight and crouchHeight are his overall heights in
//     the half-crouch of the painting and in the slide (CFG.player); hipStand is the hip-joint
//     height that gives standHeight; fullHeight is the straight figure. ankleHeight is the ankle
//     joint above the sole; foot.heel / toeJoint / toe are z offsets from the ankle.
//   * The pistol lives in his right hand (the camera side when he faces right). Anything attached
//     to a hand slot points its +Z down the forearm and its -Y to the little-finger side, so
//     with the arm raised forward the barrel is level and the grip hangs down.
//   * lumbar is the housing of the lumbar-support actuator on his lower back: the origin of
//     The Adjustment. setLumbarGlow(0..1) lights its cell.

import * as THREE from 'three';
import { CFG, PALETTE } from '../data/config.js';
import { TAU, clamp01 } from '../core/engine.js';
import { tex, labelTexture } from '../render/textures.js';
import { MAT, makeDecal, makeFlasher } from '../render/materials.js';
import { roundedBox, armorPlate, lathe, ellipsoid, cylinder, torusArc, taperedLimb, ribbedCylinder, scaleUV, mergeGeos, mesh, pivot } from '../render/geo.js';
import { buildHeroHead } from './heroface.js';

const HALF_PI = Math.PI / 2;
const D = {
  thigh: 0.45, shin: 0.44, ankle: 0.12, upperArm: 0.3, foreArm: 0.27,
  pelvisY: 1.05, hipHalf: 0.115, hipDrop: 0.04,
  spineY: 0.1, chestY: 0.19, neckY: 0.26, neckZ: -0.012, headY: 0.07, headZ: 0.008,
  clavX: 0.075, clavY: 0.205, shoulderX: 0.165, shoulderY: 0.015,
  toeY: -0.086, toeZ: 0.135
};

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();

// Moves a geometry in place: scale, then Euler rotation (XYZ), then position.
function put(geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  _q.setFromEuler(_e.set(rx, ry, rz));
  geo.applyMatrix4(_m.compose(_v.set(x, y, z), _q, _s.set(sx, sy, sz)));
  return geo;
}

const M = (name) => MAT[name] || MAT.steelDark || MAT.steel;
const ring = (R, r, y) => put(torusArc(R, r, TAU, 22, 6), 0, y, 0, HALF_PI);

// Collects geometry per material and leaves one merged mesh per material on a joint.
class Parts {
  constructor() {
    this.by = new Map();
  }

  add(matName, geo) {
    const mat = typeof matName === 'string' ? M(matName) : matName;
    let list = this.by.get(mat);
    if (!list) this.by.set(mat, (list = []));
    list.push(geo);
    return this;
  }

  into(parent, tag) {
    this.by.forEach((list, mat) => parent.add(mesh(mergeGeos(list), mat, { name: tag })));
    this.by.clear();
  }
}

// ------------------------------------------------------------------ hands
const FINGER_X = [0.0335, 0.0112, -0.0112, -0.0335];           // index .. little, towards the thumb side first
const FINGER_L = [[0.04, 0.034], [0.044, 0.037], [0.041, 0.035], [0.033, 0.028]];
const FINGER_R = [0.0128, 0.0132, 0.0126, 0.0112];
let _fingerGeos = null;

function fingerGeos() {
  if (_fingerGeos) return _fingerGeos;
  const seg = (r0, r1, len, cap) => {
    const parts = [ellipsoid(r0 * 1.06, r0 * 1.06, r0 * 1.06, 8), taperedLimb(r0, r1, len, 0, 8)];
    if (cap) parts.push(put(ellipsoid(r1, r1, r1, 8), 0, -len, 0));
    return mergeGeos(parts);
  };
  _fingerGeos = { a: [], b: [] };
  for (let k = 0; k < 4; k++) {
    const r = FINGER_R[k];
    _fingerGeos.a.push(seg(r, r * 0.93, FINGER_L[k][0], false));
    _fingerGeos.b.push(seg(r * 0.93, r * 0.8, FINGER_L[k][1], true));
  }
  _fingerGeos.ta = seg(0.0145, 0.0135, 0.038, false);
  _fingerGeos.tb = seg(0.0135, 0.0115, 0.032, true);
  return _fingerGeos;
}

// side: +1 = his left, -1 = his right. Built in a canonical frame (fingers down -Y, palm to +Z,
// thumb on the tx side), then turned so that the palms face the thighs and the thumbs point ahead.
function buildHand(side) {
  const hand = pivot(side > 0 ? 'handL' : 'handR');
  const frame = pivot('palm');
  frame.rotation.y = -side * HALF_PI;
  hand.add(frame);
  const tx = side;
  const p = new Parts();
  p.add('rubber', ellipsoid(0.044, 0.034, 0.04, 12));
  p.add('armorBlue', put(roundedBox(0.094, 0.1, 0.042, 0.018, 3), 0, -0.066, 0));
  p.add('armorBlue', put(ellipsoid(0.03, 0.036, 0.024, 10), tx * 0.034, -0.045, 0.012));
  p.add('armorTrim', put(armorPlate(0.074, 0.07, 0.012, 0.01, 0.006, 0.004), 0, -0.06, -0.022, 0, Math.PI, 0));
  p.into(frame, 'palm');

  const G = fingerGeos();
  const blue = M('armorBlue');
  const fingers = [];
  for (let k = 0; k < 4; k++) {
    const a = pivot('finger' + k + 'a', [tx * FINGER_X[k], -0.114, 0.002]);
    const b = pivot('finger' + k + 'b', [0, -FINGER_L[k][0], 0]);
    a.add(mesh(G.a[k], blue), b);
    b.add(mesh(G.b[k], blue));
    frame.add(a);
    fingers.push({ a, b });
  }
  const ta = pivot('thumbA', [tx * 0.05, -0.04, 0.014]);
  const tb = pivot('thumbB', [0, -0.038, 0]);
  ta.add(mesh(G.ta, blue), tb);
  tb.add(mesh(G.tb, blue));
  frame.add(ta);

  // where a held object goes: its +Z runs down the forearm, its -Y to the little-finger side
  const grip = new THREE.Object3D();
  grip.name = 'grip';
  grip.position.set(-tx * 0.004, -0.1, 0.034);
  const ex = new THREE.Vector3(1, 0, 0), ey = new THREE.Vector3(0, 1, 0), ez = new THREE.Vector3(0, 0, 1);
  if (side < 0) _m.makeBasis(ez, ex.clone().negate(), ey.clone().negate());
  else _m.makeBasis(ez.clone().negate(), ex, ey.clone().negate());
  grip.quaternion.setFromRotationMatrix(_m);
  frame.add(grip);
  return { hand, frame, fingers, thumb: { a: ta, b: tb }, grip, tx };
}

// ------------------------------------------------------------------ the service pistol
// +Z is the muzzle, +Y up; the origin is the middle of the grip.
function buildPistol() {
  const g = pivot('pistol');
  const p = new Parts();
  p.add('rubber', put(roundedBox(0.03, 0.095, 0.042, 0.011, 2), 0, -0.002, -0.006, 0.2, 0, 0));
  p.add('steelDark', put(roundedBox(0.034, 0.045, 0.15, 0.01, 2), 0, 0.062, 0.035));
  p.add('steelDark', put(roundedBox(0.012, 0.01, 0.014, 0.003, 1), 0, 0.089, -0.03));
  p.add('steelDark', put(roundedBox(0.008, 0.009, 0.01, 0.002, 1), 0, 0.088, 0.1));
  p.add('steelDark', put(torusArc(0.017, 0.0035, Math.PI, 10, 5), 0, 0.04, 0.03, Math.PI, HALF_PI, 0));
  p.add('steel', put(cylinder(0.014, 0.014, 0.07, 12), 0, 0.066, 0.13, HALF_PI));
  p.add('steel', put(ribbedCylinder(0.018, 0.036, 4, 0.004, 12), 0, 0.066, 0.118, HALF_PI));
  p.add('chrome', put(torusArc(0.015, 0.004, TAU, 12, 6), 0, 0.066, 0.165));
  p.add('armorYellow', put(roundedBox(0.036, 0.012, 0.06, 0.004, 1), 0, 0.062, 0.03));
  p.into(g, 'pistol');
  const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(PALETTE.boltYellow).multiplyScalar(2.4) });
  g.add(mesh(put(cylinder(0.0095, 0.0095, 0.004, 10), 0, 0.066, 0.166, HALF_PI), glowMat, { cast: false, receive: false, name: 'emitter' }));
  const muzzle = new THREE.Object3D();
  muzzle.name = 'muzzle';
  muzzle.position.set(0, 0.066, 0.172);
  g.add(muzzle);
  return { group: g, muzzle };
}

// ------------------------------------------------------------------ the rig
class HeroRig {
  constructor() {
    this.root = pivot('walt');
    this.joints = {};
    this.slots = {};
    this.dims = {
      thigh: D.thigh, shin: D.shin, upperArm: D.upperArm, foreArm: D.foreArm,
      hipHeight: D.thigh + D.shin + D.ankle,
      standHeight: CFG.player.standHeight || 1.75,
      crouchHeight: CFG.player.slideH || 0.9,
      hipStand: 0.84, fullHeight: 1.955, pelvisDrop: D.hipDrop,
      hipHalf: D.hipHalf, shoulderHalf: D.clavX + D.shoulderX, shoulderHeight: D.pelvisY + D.spineY + D.chestY + D.clavY + D.shoulderY,
      ankleHeight: D.ankle, hand: 0.19,
      foot: { heel: -0.075, toeJoint: D.toeZ, toe: 0.243, width: 0.138 }
    };
    this._gunSide = -1;
    this._flasher = null;
    this._build();
  }

  _joint(name, parent, x, y, z) {
    const g = pivot(name, [x, y, z]);
    g.userData.rest = g.position.clone();
    parent.add(g);
    this.joints[name] = g;
    return g;
  }

  _slot(name, parent, x, y, z) {
    const o = new THREE.Object3D();
    o.name = 'slot:' + name;
    o.position.set(x, y, z);
    parent.add(o);
    this.slots[name] = o;
    return o;
  }

  _build() {
    const J = this.joints;
    const p = new Parts();

    // ---- pelvis
    const hips = this._joint('hips', this.root, 0, D.pelvisY, 0);
    p.add('undersuit', put(ellipsoid(0.172, 0.118, 0.132, 18), 0, -0.03, 0));
    p.add('armorTrim', put(torusArc(0.17, 0.027, TAU, 28, 8), 0, 0.052, 0, HALF_PI, 0, 0, 1, 0.83, 1));
    p.add('brass', put(roundedBox(0.072, 0.052, 0.022, 0.009, 2), 0, 0.052, 0.143));
    p.add('armorYellow', put(armorPlate(0.2, 0.17, 0.024, 0.045, 0.028, 0.008), 0, -0.05, 0.108, 0.14, 0, 0));
    p.add('armorYellow', put(armorPlate(0.21, 0.15, 0.022, 0.05, 0.02, 0.008), 0, -0.04, -0.112, -0.1, Math.PI, 0));
    for (const s of [1, -1]) p.add('armorYellow', put(armorPlate(0.17, 0.19, 0.022, 0.035, 0.022, 0.008), s * 0.162, -0.045, 0, 0, s * HALF_PI, 0));
    p.add('rubber', put(roundedBox(0.055, 0.085, 0.085, 0.016, 2), 0.19, 0.03, -0.035));          // pouch
    p.add('rubber', put(roundedBox(0.04, 0.11, 0.07, 0.012, 2), -0.19, -0.02, 0.005));            // holster
    p.add('steel', put(cylinder(0.03, 0.03, 0.15, 14), 0.105, -0.005, -0.15));                    // his thermos
    p.add('armorTrim', put(cylinder(0.022, 0.03, 0.03, 12), 0.105, 0.085, -0.15));
    p.into(hips, 'pelvis');
    this._slot('belt', hips, -0.2, 0, 0.005);

    // ---- waist, belly and the lumbar actuator
    const spine = this._joint('spine', hips, 0, D.spineY, 0);
    p.add('rubber', put(ribbedCylinder(0.156, 0.14, 5, 0.011, 24), 0, -0.005, 0, 0, 0, 0, 1, 1, 0.84));
    p.add('armorYellow', put(scaleUV(ellipsoid(0.186, 0.124, 0.157, 22), 2, 1), 0, 0.088, 0.02));
    p.into(spine, 'belly');
    this.lumbar = mesh(roundedBox(0.2, 0.15, 0.075, 0.026, 3), M('steelDark'), { pos: [0, 0.04, -0.158], name: 'lumbar' });
    spine.add(this.lumbar);
    p.add('brass', put(torusArc(0.041, 0.0075, TAU, 20, 6), 0, 0.005, -0.04));
    for (const s of [1, -1]) {
      p.add('chrome', put(cylinder(0.013, 0.013, 0.2, 10), s * 0.096, 0, -0.03));
      p.add('steelDark', put(cylinder(0.019, 0.019, 0.03, 10), s * 0.096, 0.095, -0.03));
      p.add('steelDark', put(cylinder(0.019, 0.019, 0.03, 10), s * 0.096, -0.095, -0.03));
    }
    p.add('hazard', put(roundedBox(0.17, 0.022, 0.008, 0.003, 1), 0, -0.055, -0.038));
    for (let i = 0; i < 3; i++) p.add('rubber', put(roundedBox(0.03, 0.006, 0.008, 0.002, 1), 0.066, 0.018 + i * 0.013, -0.038));
    p.into(this.lumbar, 'lumbarParts');
    this._lensBase = new THREE.Color(PALETTE.specialCyan);
    this._lens = mesh(put(cylinder(0.036, 0.036, 0.012, 20), 0, 0.005, -0.04, HALF_PI), new THREE.MeshBasicMaterial({ color: 0x000000 }), { cast: false, receive: false, name: 'lumbarCell' });
    this.lumbar.add(this._lens);
    try {
      const label = makeDecal(labelTexture('LIFT WITH YOUR LEGS', { w: 512, h: 96, bg: null, fg: '#f2e9c8' }));
      this.lumbar.add(mesh(new THREE.PlaneGeometry(0.16, 0.03), label, { pos: [0, 0.058, -0.0385], rot: [0, Math.PI, 0], cast: false, name: 'lumbarLabel' }));
    } catch (err) {
      /* the label is optional */
    }

    // ---- chest
    const chest = this._joint('chest', spine, 0, D.chestY, 0);
    p.add('armorYellow', put(scaleUV(ellipsoid(0.228, 0.178, 0.172, 28), 3, 2), 0, 0.092, 0.008));
    p.add('armorYellow', put(armorPlate(0.3, 0.15, 0.022, 0.052, 0.022, 0.01), 0, 0.155, 0.168, -0.12, 0, 0));
    p.add('armorTrim', put(armorPlate(0.24, 0.016, 0.012, 0.028, 0, 0.004), 0, 0.07, 0.178));
    p.add('armorBlue', put(torusArc(0.09, 0.03, TAU, 24, 8), 0, 0.243, -0.01, HALF_PI, 0, 0, 1, 0.92, 1));
    for (const s of [1, -1]) {
      p.add('armorBlue', put(ellipsoid(0.085, 0.034, 0.095, 14), s * 0.135, 0.222, -0.004, 0, 0, -s * 0.25));
      p.add('steelDark', put(cylinder(0.022, 0.026, 0.06, 12), s * 0.07, 0.225, -0.165));
    }
    p.add('armorBlue', put(roundedBox(0.25, 0.19, 0.075, 0.03, 3), 0, 0.115, -0.158));
    p.add('hazard', put(roundedBox(0.2, 0.03, 0.008, 0.003, 1), 0, 0.05, -0.197));
    p.into(chest, 'torso');
    this._slot('back', chest, 0, 0.115, -0.2);
    try {
      chest.add(mesh(new THREE.PlaneGeometry(0.13, 0.065), makeDecal(tex('badge')), { pos: [0.078, 0.16, 0.169], rot: [-0.12, 0.33, 0], cast: false, name: 'badge' }));
    } catch (err) {
      /* the badge is optional */
    }
    chest.add(mesh(ellipsoid(0.007, 0.007, 0.005, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 2.2, 0.8) }), { pos: [-0.09, 0.2, 0.158], cast: false, receive: false, name: 'onShiftLight' }));

    // ---- neck and head
    const neck = this._joint('neck', chest, 0, D.neckY, D.neckZ);
    p.add('rubber', lathe([[0.08, -0.03], [0.076, 0.015], [0.071, 0.042], [0.062, 0.046]], 20));
    p.into(neck, 'collar');
    const headJ = this._joint('head', neck, 0, D.headY, D.headZ);
    this.head = buildHeroHead();
    headJ.add(this.head.root);

    // ---- arms
    for (const s of [1, -1]) {
      const T = s > 0 ? 'L' : 'R';
      const clav = this._joint('clav' + T, chest, s * D.clavX, D.clavY, 0);
      const shoulder = this._joint('shoulder' + T, clav, s * D.shoulderX, D.shoulderY, 0);
      p.add('armorBlue', put(scaleUV(ellipsoid(0.118, 0.112, 0.12, 18), 2, 1), s * 0.008, 0, 0));
      p.add('armorTrim', put(torusArc(0.108, 0.011, TAU, 22, 6), s * 0.008, 0.035, 0, HALF_PI));
      p.add('armorTrim', put(torusArc(0.112, 0.011, TAU, 22, 6), s * 0.008, -0.03, 0, HALF_PI));
      p.add('rubber', taperedLimb(0.072, 0.064, D.upperArm, 0.004, 12));
      for (let k = 0; k < 3; k++) {
        const r = 0.094 - k * 0.005;
        p.add('armorBlue', put(ellipsoid(r, 0.04, r, 14), 0, -0.115 - k * 0.062, 0));
      }
      p.into(shoulder, 'upperArm' + T);

      const elbow = this._joint('elbow' + T, shoulder, 0, -D.upperArm, 0);
      p.add('rubber', ellipsoid(0.066, 0.064, 0.066, 12));
      p.add('armorBlue', put(ellipsoid(0.05, 0.062, 0.042, 12), 0, -0.005, -0.04));
      p.add('rubber', taperedLimb(0.062, 0.05, D.foreArm, 0.004, 12));
      p.add('armorBlue', put(ellipsoid(0.08, 0.04, 0.08, 14), 0, -0.07, 0));
      p.add('armorYellow', lathe([[0.058, -0.105], [0.078, -0.118], [0.085, -0.15], [0.083, -0.225], [0.07, -0.25], [0.05, -0.255]], 20));
      p.add('armorTrim', ring(0.085, 0.008, -0.135));
      p.into(elbow, 'foreArm' + T);

      const wrist = this._joint('wrist' + T, elbow, 0, -D.foreArm, 0);
      const h = buildHand(s);
      wrist.add(h.hand);
      this['_hand' + T] = h;
      this['hand' + T] = h.hand;
      this.slots['hand' + T] = h.grip;
    }

    // ---- legs
    for (const s of [1, -1]) {
      const T = s > 0 ? 'L' : 'R';
      const hip = this._joint('hip' + T, hips, s * D.hipHalf, -D.hipDrop, 0);
      p.add('undersuit', put(ellipsoid(0.098, 0.092, 0.1, 12), 0, -0.012, 0));
      p.add('armorBlue', scaleUV(taperedLimb(0.106, 0.082, D.thigh, 0.012, 16), 2, 2));
      p.add('armorYellow', put(armorPlate(0.165, 0.25, 0.024, 0.06, 0.022, 0.009), s * 0.014, -0.175, 0.1, 0.05, s * 0.4, 0));
      p.add('armorTrim', ring(0.097, 0.011, -0.33));
      p.into(hip, 'thigh' + T);

      const knee = this._joint('knee' + T, hip, 0, -D.thigh, 0);
      p.add('rubber', ellipsoid(0.08, 0.076, 0.08, 12));
      p.add('armorBlue', put(ellipsoid(0.073, 0.083, 0.052, 14), 0, 0, 0.048));
      p.add('brass', put(ellipsoid(0.014, 0.014, 0.01, 8), 0, 0, 0.099));
      p.add('armorBlue', taperedLimb(0.079, 0.07, 0.23, 0.01, 14));
      p.add('armorTrim', put(armorPlate(0.1, 0.17, 0.018, 0.035, 0.012, 0.006), 0, -0.13, 0.066));
      p.add('armorBlue', scaleUV(lathe([[0.07, -0.2], [0.1, -0.208], [0.105, -0.228], [0.098, -0.27], [0.09, -0.37], [0.092, -D.shin]], 20), 2, 1));
      p.add('armorYellow', ring(0.103, 0.012, -0.222));
      p.into(knee, 'shin' + T);

      const ankle = this._joint('ankle' + T, knee, 0, -D.shin, 0);
      p.add('rubber', put(ellipsoid(0.074, 0.06, 0.08, 12), 0, -0.012, 0));
      p.add('armorBlue', put(roundedBox(0.128, 0.094, 0.2, 0.04, 3), 0, -0.057, 0.036));
      p.add('armorBlue', put(ellipsoid(0.058, 0.05, 0.05, 10), 0, -0.035, -0.045));
      p.add('rubber', put(roundedBox(0.138, 0.036, 0.21, 0.013, 2), 0, -0.102, 0.03));
      p.into(ankle, 'boot' + T);

      const toe = this._joint('toe' + T, ankle, 0, D.toeY, D.toeZ);
      p.add('armorBlue', put(ellipsoid(0.066, 0.05, 0.078, 14), 0, 0.012, 0.03));
      p.add('rubber', put(roundedBox(0.136, 0.036, 0.115, 0.013, 2), 0, -0.016, 0.05));
      p.into(toe, 'toe' + T);
    }

    // ---- pistol, hands, flash
    const gun = buildPistol();
    this.pistol = gun.group;
    this.muzzle = gun.muzzle;
    this.attach(this.pistol, 'handR');
    this.setFingerCurl('R', 0.7);
    this.setFingerCurl('L', 0.35);
    this.setLumbarGlow(0);
    try {
      this._flasher = makeFlasher(this.root);
    } catch (err) {
      this._flasher = null;
    }
    void J;
  }

  // ---------------------------------------------------------------- controls
  setFlash(v) {
    const f = this._flasher;
    if (!f) return;
    if (typeof f.set === 'function') f.set(clamp01(v || 0));
    if (typeof f.update === 'function') f.update(0);
  }

  setLumbarGlow(v) {
    const k = 0.3 + 5 * clamp01(v || 0);
    this._lens.material.color.copy(this._lensBase).multiplyScalar(k);
  }

  setHelmet(on) {
    this.head.setHelmet(on);
  }

  // slots: handL, handR, belt, back. The object keeps its local transform as an offset.
  attach(obj, slot) {
    const node = this.slots[slot];
    if (!node || !obj) return null;
    node.add(obj);
    if (obj === this.pistol) {
      obj.position.set(0, 0, 0);
      obj.rotation.set(0, 0, 0);
      this._gunSide = slot === 'handL' ? 1 : slot === 'handR' ? -1 : 0;
    }
    return node;
  }

  // side: 'L' | 'R' (or 1 | -1). v: 0 = open hand, 1 = fist. The trigger finger of the gun hand
  // stays a little straighter.
  setFingerCurl(side, v) {
    const left = side === 1 || side === 'L' || side === 'l' || side === 'left';
    const h = left ? this._handL : this._handR;
    if (!h) return;
    const c = clamp01(v || 0);
    const gun = this._gunSide === (left ? 1 : -1);
    for (let k = 0; k < h.fingers.length; k++) {
      const f = h.fingers[k];
      const ck = gun && k === 0 ? c * 0.55 : c;
      f.a.rotation.x = -(0.1 + 1.3 * ck) - k * 0.03 * ck;
      f.a.rotation.z = h.tx * (1.5 - k) * 0.05 * (1 - ck);
      f.b.rotation.x = -(0.14 + 1.45 * ck);
    }
    h.thumb.a.rotation.set(-(0.3 + 0.55 * c), 0, h.tx * (0.72 - 0.4 * c));
    h.thumb.b.rotation.x = -(0.1 + 0.8 * c);
  }
}

export function buildHero() {
  return new HeroRig();
}